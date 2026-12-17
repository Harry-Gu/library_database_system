// 测试构建仅向内存种子附加四次爽约，不修改生产构建或暴露测试路由。
import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "";
process.env.APP_ID = "isolated-credit";
process.env.APP_SECRET = "isolated-credit-test";
const testBundle = "scripts/credit-test-build.mjs";
await build({
  entryPoints: ["api/boot.ts"], bundle: true, outfile: testBundle, platform: "node",
  format: "esm", packages: "external", loader: {".sql":"text"},
  plugins: [{name: "fixture", setup(ctx) {
    ctx.onLoad({filter:/03_seed\.sql$/}, ({path}) => ({
      contents: readFileSync(path,"utf8") + "\n" + readFileSync("scripts/fixtures/credit.sql","utf8"), loader:"text"
    }));
  }}],
});
try {
  const { default: app } = await import("./credit-test-build.mjs");
  let cookie = "";
  async function call(path, method="GET", body, status=200) {
    const res = await app.request("/api/"+path, {method, headers:{cookie, "content-type":"application/json"}, body: JSON.stringify(body)});
    const data = await res.json();
    assert.equal(res.status, status, path + " " + JSON.stringify(data).slice(0,150));
    if (res.headers.has("set-cookie")) cookie=res.headers.get("set-cookie").split(";")[0];
    return data;
  }
  const login = (account,password)=>call("auth/login","POST",{account,password});
  const list = "admin/reservations?status=expired&search=reader";
  await login("reader","demo123");
  const {credit, reservations} = await call("library/bootstrap");
  assert.equal(credit.violationCount,4);
  assert.equal(credit.canReserve,false);
  const day = new Date(Date.now()+8*86400000).toISOString().slice(0,10);
  const input={seatId:35,start:day+"T02:00:00.000Z",end:day+"T03:00:00.000Z"};
  assert.equal((await call("reservations","POST",input,403)).code,"CREDIT_RESTRICTED");
  await call(list,"GET",undefined,403);
  const del=(id,n=200)=>call("admin/reservations/"+id,"DELETE",undefined,n);
  await del(reservations.find(r=>r.status==="expired").reservationId,403);
  await login("admin","admin123");
  await del(reservations.find(r=>r.status==="reserved").reservationId,409);
  const {records}=await call(list);
  assert.equal(records.length,4);
  await del(records[0].id);
  await del(records[0].id,409);
  assert.equal((await call(list)).records[0].creditStatus,"restricted");
  await del(records[1].id);
  await login("reader","demo123");
  const after=(await call("library/bootstrap")).credit;
  assert.equal(after.violationCount,2);
  assert.equal(after.creditStatus,"warning");
  assert.equal(after.canReserve,true);
  await call("reservations","POST",input,201);
  console.log("Credit API checks passed");
} finally { rmSync(testBundle,{force:true}); }
