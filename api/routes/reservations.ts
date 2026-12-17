import { sql } from "../statements";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { getDb } from "../db";
import { requireUser } from "../security";
import type { SessionUser } from "../../contracts/library";
import { mapReservation } from "../mappers";
import { routeError } from "./helpers";

export const reservationRoutes = new Hono();

async function detail(db: Awaited<ReturnType<typeof getDb>>, id: number) {
  const result = await db.query(sql.reservationDetail, [id]);
  return mapReservation(result.rows[0]);
}

reservationRoutes.post("/", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const parsed = z.object({ seatId: z.number().int().positive(), start: z.iso.datetime(), end: z.iso.datetime() }).safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: "预约参数不完整或时间格式无效" }, 400);
    const db = await getDb();
    const result = await db.query<{ reservation_id: number }>(
      sql.createReservation,
      [user.userId, parsed.data.seatId, parsed.data.start, parsed.data.end, "user"],
    );
    return c.json({ reservation: await detail(db, Number(result.rows[0].reservation_id)) }, 201);
  } catch (error) { return routeError(c, error); }
});

async function transition(c: Context, action: "cancel" | "check-in" | "check-out") {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const id = z.coerce.number().int().positive().parse(c.req.param("id"));
    const db = await getDb();
    const statement = { cancel: sql.cancel, "check-in": sql.checkIn, "check-out": sql.checkOut }[action];
    await db.query(statement, [id, user.userId, null]);
    return c.json({ reservation: await detail(db, id) });
  } catch (error) { return routeError(c, error); }
}

reservationRoutes.post("/:id/cancel", async (c) => transition(c, "cancel"));
reservationRoutes.post("/:id/check-in", async (c) => transition(c, "check-in"));
reservationRoutes.post("/:id/check-out", async (c) => transition(c, "check-out"));

export const maintenanceRoutes = new Hono();
maintenanceRoutes.post("/", async (c) => {
  const user: SessionUser | Response = requireUser(c); if (user instanceof Response) return user;
  try {
    const parsed = z.object({ seatId: z.number().int().positive(), title: z.string().min(2).max(80), description: z.string().min(4).max(500), priority: z.enum(["low", "medium", "high"]).default("medium") }).safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: "请填写座位、问题标题和至少 4 个字的问题描述" }, 400);
    const db = await getDb();
    const result = await db.query(
      sql.report,
      [parsed.data.seatId, user.userId, parsed.data.title, parsed.data.description, parsed.data.priority],
    );
    return c.json({ orderId: Number(result.rows[0].order_id) }, 201);
  } catch (error) { return routeError(c, error); }
});
