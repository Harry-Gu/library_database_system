import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const db = new PGlite({ extensions: { postgis, btree_gist, pgcrypto } });
const read = (name: string) => readFileSync(new URL(`../db/sql/${name}`, import.meta.url), "utf8");
await db.exec(read("01_schema.sql"));
// 对照 psql 清单与生产打包入口，避免遗漏模块或改变依赖顺序。
const modules = [...read("02_functions.sql").matchAll(/^\\ir (functions\/\w+\.sql)$/gm)].map(m => m[1]);
const loader = read("../functions.ts");
const imports = new Map([...loader.matchAll(/import (\w+) from "\.\/sql\/(.+?)";/g)].map(m => [m[1], m[2]]));
const ordered = loader.match(/functionsSql = \[(.+?)\]/)![1].split(", ").map(name => imports.get(name));
assert.ok(modules.length > 0);
assert.deepEqual(ordered, modules);
for (const file of modules) await db.exec(read(file));
await db.exec(read("03_seed.sql"));

const version = await db.query<{ version: string }>("SELECT postgis_version() AS version");
const counts = await db.query<{ seats: number; users: number; reservations: number }>(
  `SELECT (SELECT count(*)::int FROM seat) AS seats,
          (SELECT count(*)::int FROM app_user) AS users,
          (SELECT count(*)::int FROM reservation) AS reservations`,
);
assert.equal(counts.rows[0].seats, 100);
assert.equal(counts.rows[0].users, 62);
assert.ok(counts.rows[0].reservations >= 90);

const demo = await db.query<{ starts_at: Date; ends_at: Date }>(
  "SELECT starts_at, ends_at FROM reservation WHERE user_id = 1 ORDER BY starts_at DESC LIMIT 1",
);
const { starts_at: start, ends_at: end } = demo.rows[0];
let overlapRejected = false;
try {
  await db.query("SELECT create_reservation(3, 35, $1, $2, 'simulation')", [start, end]);
} catch (error) {
  overlapRejected = (error as { code?: string }).code === "23P01";
}
assert.ok(overlapRejected, "同一座位重叠预约必须被排除约束拒绝");

const adjacent = await db.query<{ reservation_id: number }>(
  "SELECT (create_reservation(3, 35, $1, $1::timestamptz + interval '1 hour', 'simulation')).reservation_id", [end],
);
const adjacentId = adjacent.rows[0].reservation_id;
assert.ok(adjacentId, "半开区间应允许前一条结束时刻接续预约");
await db.query("SELECT check_in_reservation($1, 3, $2)", [adjacentId, new Date(end.getTime() + 5 * 60_000)]);
await db.query("SELECT check_out_reservation($1, 3, $2)", [adjacentId, new Date(end.getTime() + 45 * 60_000)]);

let illegalTransitionRejected = false;
try {
  await db.query("UPDATE reservation SET status = 'reserved' WHERE reservation_id = $1", [adjacentId]);
} catch { illegalTransitionRejected = true; }
assert.ok(illegalTransitionRejected, "终态预约不可回退为已预约");

const spatial = await db.query<{ name: string; distance: number }>(
  `SELECT n.name, ST_Distance(n.position, s.position) AS distance
   FROM seat s JOIN zone z ON z.zone_id = s.zone_id
   JOIN nav_node n ON n.floor_id = z.floor_id AND n.kind = 'corridor'
   WHERE s.seat_id = 35
   ORDER BY n.position <-> s.position LIMIT 1`,
);
assert.ok(spatial.rows[0].distance > 0);

const crud = await db.query<{ reservation_id: number }>(
  "SELECT (create_reservation(3, 35, $1, $1::timestamptz + interval '1 hour', 'simulation')).reservation_id",
  [new Date(end.getTime() + 60 * 60_000)],
);
const crudId = crud.rows[0].reservation_id;
await db.query("SELECT cancel_reservation($1, 3, $2)", [crudId, start]);
const removed = await db.query(
  "DELETE FROM reservation WHERE reservation_id = $1 AND status = 'cancelled' RETURNING reservation_id", [crudId],
);
assert.equal(removed.rows.length, 1);

// 再执行一份可直接交给 PostgreSQL/psql 的原生 SQL 验收；文件内部会回滚。
await db.exec(read("05_acceptance_tests.sql"));
await db.exec(read("06_credit_tests.sql"));

console.log(JSON.stringify({
  ok: true,
  engine: "PostgreSQL (PGlite)",
  postgis: version.rows[0].version,
  ...counts.rows[0],
  checks: ["重叠预约拒绝", "相邻时段接续", "签到签退", "非法状态回退拒绝", "PostGIS KNN", "取消后删除", "区域实时余量", "开放时间三级继承", "智能推荐", "导航避障", "时段规则一致性", "跨预约去重", "签到截止边界", "超时释放", "维修联动", "自动签退与恢复开放", "信用窗口、撤销、到期与再次处罚"],
  nearestNode: spatial.rows[0],
}, null, 2));
await db.close();
