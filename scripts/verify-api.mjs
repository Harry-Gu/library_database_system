// 只在构建后的内存演示库执行，不连接外部数据库。
import assert from "node:assert/strict";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "";
process.env.APP_SECRET = "isolated-test-secret";
process.env.APP_ID = "seat-tests";
const { default: app } = await import("../dist/boot.js");
let cookie = "";
async function request(path, body, expected = 200, method = body ? "POST" : "GET") {
  const response = await app.request("/api/" + path, {
    method, headers: { cookie, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, expected, path + " " + JSON.stringify(result).slice(0, 180));
  if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
  return result;
}

await request("auth/login", { account: "reader", password: "demo123" });
const { floors } = await request("library/bootstrap");
assert.equal(floors.length, 3);
const day = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
const start = day + "T00:00:00.000Z", end = day + "T01:00:00.000Z";
const range = new URLSearchParams({ start, end });
const { seats } = await request("library/seats?floorId=3&" + range);
assert.ok(seats.length && seats.every(s => s.displayStatus !== "available"));
const { availability } = await request("library/zones/availability?" + range);
assert.ok(availability.filter(a => a.floorId === 3).every(a => a.freeSeats === 0));
const { recommendations } = await request("library/recommend?" + range);
assert.ok(recommendations.length && recommendations.every(r => r.floorId !== 3));
const seatId = recommendations[0].seatId;
const { reservation } = await request("reservations", { seatId, start, end }, 201);
const path = "reservations/" + reservation.reservationId;
await request(path + "/check-in", {}, 400);
const { orderId } = await request("maintenance", { seatId, title: "故障", description: "测试自动取消" }, 201);
const { reservations } = await request("library/bootstrap");
assert.equal(reservations.find(r => r.reservationId === reservation.reservationId).status, "cancelled");
const { nodes } = await request("navigation/nodes?floorId=1");
await request("navigation/route?originNodeId=" + nodes.find(n => n.accessible).nodeId + "&seatId=85");
await request("auth/login", { account: "admin", password: "admin123" });
await request("admin/maintenance");
await request("admin/seats/" + seatId, {status:"available"}, 400, "PATCH");
await request("admin/maintenance/" + orderId, {status:"resolved"}, 200, "PATCH");
await request("admin/simulation", {count: 30, seed: 1122});
await request("library/operations");
console.log("API checks passed");
