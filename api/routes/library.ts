import { sql } from "../statements";
import { Hono } from "hono";
import { z } from "zod";
import { getDb, databaseLabel } from "../db";
import { requireUser } from "../security";
import { mapReservation, mapSeat } from "../mappers";
import { getStats, listFloors } from "../services/library";
import { routeError } from "./helpers";

export const libraryRoutes = new Hono();

libraryRoutes.get("/bootstrap", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const db = await getDb();
    const [floors, reservations, stats, postgis, credit] = await Promise.all([
      listFloors(db),
      db.query(sql.userReservations, [user.userId]),
      getStats(db),
      db.query<{ version: string }>(sql.postgisVersion),
      db.query(sql.credit, [user.userId]),
    ]);
    return c.json({ user, credit: credit.rows[0], floors, reservations: reservations.rows.map(mapReservation), stats,
      database: { engine: databaseLabel(db.mode), postgis: postgis.rows[0].version } });
  } catch (error) { return routeError(c, error); }
});

libraryRoutes.get("/seats", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const q = c.req.query();
    const parsed = z.object({ floorId: z.coerce.number().int().positive(), start: z.iso.datetime(), end: z.iso.datetime() }).safeParse(q);
    if (!parsed.success) return c.json({ error: "请选择有效的楼层和预约时段" }, 400);
    if (new Date(parsed.data.end) <= new Date(parsed.data.start)) return c.json({ error: "结束时间必须晚于开始时间" }, 400);
    const db = await getDb();
    const result = await db.query(
      sql.floorSeats,
      [parsed.data.floorId, parsed.data.start, parsed.data.end,
        Number(q.zoneId || 0), q.power === "1", q.window === "1", q.lamp === "1", q.accessible === "1"],
    );
    return c.json({ seats: result.rows.map(mapSeat) });
  } catch (error) { return routeError(c, error); }
});

const rangeQuery = (q: Record<string, string>) =>
  z.object({ start: z.iso.datetime(), end: z.iso.datetime() }).safeParse(q);

libraryRoutes.get("/zones/availability", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const parsed = rangeQuery(c.req.query());
    if (!parsed.success || new Date(parsed.data.end) <= new Date(parsed.data.start)) return c.json({ error: "请提供有效的查询时段" }, 400);
    const db = await getDb();
    const result = await db.query(
      sql.availability,
      [parsed.data.start, parsed.data.end],
    );
    return c.json({
      availability: result.rows.map((r) => ({
        zoneId: Number(r.zone_id), floorId: Number(r.floor_id),
        totalSeats: Number(r.total_seats), operationalSeats: Number(r.operational_seats),
        bookedSeats: Number(r.booked_seats), freeSeats: Number(r.free_seats),
      })),
    });
  } catch (error) { return routeError(c, error); }
});

libraryRoutes.get("/recommend", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const q = c.req.query();
    const parsed = rangeQuery(q);
    if (!parsed.success) return c.json({ error: "请提供有效的预约时段" }, 400);
    if (new Date(parsed.data.end) <= new Date(parsed.data.start)) return c.json({ error: "结束时间必须晚于开始时间" }, 400);
    const db = await getDb();
    const result = await db.query(
      sql.recommendations,
      [parsed.data.start, parsed.data.end,
        q.power === "1", q.window === "1", q.lamp === "1", q.accessible === "1", q.quiet === "1"],
    );
    return c.json({
      recommendations: result.rows.map((r) => ({
        seatId: Number(r.seat_id), seatCode: String(r.seat_code),
        zoneId: Number(r.zone_id), zoneName: String(r.zone_name), zoneType: r.zone_type as "quiet" | "general" | "collaboration" | "digital",
        floorId: Number(r.floor_id), floorName: String(r.floor_name), levelNo: Number(r.level_no),
        x: Number(r.x), y: Number(r.y),
        hasPower: Boolean(r.has_power), nearWindow: Boolean(r.near_window),
        hasLamp: Boolean(r.has_lamp), accessible: Boolean(r.accessible),
        matchedPreferences: Number(r.matched_preferences),
        zoneFree: Number(r.zone_free), zoneTotal: Number(r.zone_total),
      })),
    });
  } catch (error) { return routeError(c, error); }
});

libraryRoutes.get("/stats", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try { return c.json({ stats: await getStats(await getDb()) }); }
  catch (error) { return routeError(c, error); }
});

libraryRoutes.get("/operations", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const db = await getDb();
    const result = await db.query(
      sql.operations,
    );
    return c.json({ operations: result.rows.map((r) => ({ ...r, at: new Date(String(r.at)).toISOString() })) });
  } catch (error) { return routeError(c, error); }
});
