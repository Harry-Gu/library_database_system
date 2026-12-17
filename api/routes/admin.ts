import { sql } from "../statements";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../db";
import { requireAdmin } from "../security";
import { runSimulation } from "../services/simulation";
import { routeError } from "./helpers";

export const adminRoutes = new Hono();

adminRoutes.get("/maintenance", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const db = await getDb();
    const result = await db.query(
      sql.orders,
    );
    return c.json({ orders: result.rows.map((r) => ({ ...r, created_at: new Date(String(r.created_at)).toISOString(), resolved_at: r.resolved_at ? new Date(String(r.resolved_at)).toISOString() : null })) });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.patch("/maintenance/:id", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const id = z.coerce.number().int().positive().parse(c.req.param("id"));
    const status = z.enum(["open", "in_progress", "resolved", "closed"]).parse((await c.req.json()).status);
    const db = await getDb();
    await db.query(sql.updateOrder, [id, status]);
    return c.json({ ok: true });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.patch("/seats/:id", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const id = z.coerce.number().int().positive().parse(c.req.param("id"));
    const status = z.enum(["available", "disabled", "maintenance"]).parse((await c.req.json()).status);
    const db = await getDb();
    const result = await db.query(sql.setSeatStatus, [status, id]);
    if (!result.rows.length) return c.json({ error: "座位不存在" }, 404);
    return c.json({ ok: true });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.post("/seats", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const input = z.object({ zoneId: z.number().int().positive(), seatCode: z.string().min(3).max(30), x: z.number(), y: z.number(), hasPower: z.boolean().default(false), accessible: z.boolean().default(false) }).parse(await c.req.json());
    const db = await getDb();
    const result = await db.query(
      sql.addSeat,
      [input.zoneId, input.seatCode, input.x, input.y, input.hasPower, input.accessible],
    );
    return c.json({ seatId: Number(result.rows[0].seat_id) }, 201);
  } catch (error) { return routeError(c, error); }
});

adminRoutes.patch("/zones/:id", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const id = z.coerce.number().int().positive().parse(c.req.param("id"));
    const input = z.object({ maxBookingMinutes: z.number().int().min(30).max(480), isQuiet: z.boolean() }).parse(await c.req.json());
    const db = await getDb();
    await db.query(sql.updateZone, [input.maxBookingMinutes, input.isQuiet, id]);
    return c.json({ ok: true });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.patch("/floors/:id", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const id = z.coerce.number().int().positive().parse(c.req.param("id"));
    // openTime/closeTime 同时为 null 表示恢复继承馆级；否则为 "HH:MM" 的楼层覆盖。
    const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "时间格式应为 HH:MM");
    const input = z.object({ openTime: time.nullable(), closeTime: time.nullable() }).parse(await c.req.json());
    if ((input.openTime === null) !== (input.closeTime === null)) {
      return c.json({ error: "开放时间需成对设置，或同时留空以继承馆级时间" }, 400);
    }
    if (input.openTime && input.closeTime && input.openTime >= input.closeTime) {
      return c.json({ error: "闭馆时间必须晚于开放时间" }, 400);
    }
    const db = await getDb();
    const result = await db.query(
      sql.updateFloor,
      [input.openTime, input.closeTime, id],
    );
    if (!result.rows.length) return c.json({ error: "楼层不存在" }, 404);
    return c.json({ ok: true });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.get("/reservations", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  const params = z.object({
    status: z.enum(["expired", "cancelled"]).default("expired"),
    search: z.string().trim().max(100).default(""),
    before: z.coerce.number().int().positive().safe().optional(),
  }).safeParse(c.req.query());
  if (!params.success) return c.json({ error: "查询参数无效" }, 400);
  try {
    const { status, search, before } = params.data;
    const db = await getDb();
    const { rows } = await db.query(sql.creditHistory, [status, search, before ?? null]);
    return c.json({ records: rows.slice(0, 20).map(r => ({ ...r, id: Number(r.id) })), hasMore: rows.length > 20 });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.delete("/reservations/:id", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const id = z.coerce.number().int().positive().parse(c.req.param("id"));
    const db = await getDb();
    const result = await db.query(sql.deleteReservation, [id]);
    if (!result.rows.length) return c.json({ error: "仅无使用记录的已取消或已过期预约可删除" }, 409);
    return c.json({ ok: true });
  } catch (error) { return routeError(c, error); }
});

adminRoutes.post("/simulation", async (c) => {
  const user = requireAdmin(c); if (user instanceof Response) return user;
  try {
    const input = z.object({ count: z.number().int().min(1).max(50).default(12), seed: z.number().int().default(20261123) }).parse(await c.req.json());
    const db = await getDb();
    const events = await runSimulation(db, input.count, input.seed);
    return c.json({ events, model: "泊松到达：相邻操作间隔 Δt ~ Exp(λ)，高峰 λ=0.46/min，平峰 λ=0.20/min" });
  } catch (error) { return routeError(c, error); }
});
