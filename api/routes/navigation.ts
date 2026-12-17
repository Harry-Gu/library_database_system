import { sql } from "../statements";
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../db";
import { requireUser } from "../security";
import { findNavigationRoute } from "../services/navigation";
import { routeError } from "./helpers";

export const navigationRoutes = new Hono();

navigationRoutes.get("/nodes", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const floorId = z.coerce.number().int().positive().parse(c.req.query("floorId"));
    const db = await getDb();
    const result = await db.query(
      sql.nodes, [floorId],
    );
    return c.json({ nodes: result.rows.map((n) => ({
      nodeId: Number(n.node_id), floorId: Number(n.floor_id), name: String(n.name), kind: n.kind,
      x: Number(n.x), y: Number(n.y), accessible: Boolean(n.accessible),
    })) });
  } catch (error) { return routeError(c, error); }
});

navigationRoutes.get("/route", async (c) => {
  const user = requireUser(c); if (user instanceof Response) return user;
  try {
    const parsed = z.object({
      originNodeId: z.coerce.number().int().positive(), seatId: z.coerce.number().int().positive(),
      accessible: z.enum(["0", "1"]).default("1"),
      preference: z.enum(["auto", "elevator", "stairs"]).default("auto"),
    }).safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "请选择当前位置和目标座位" }, 400);
    const db = await getDb();
    const route = await findNavigationRoute(db, parsed.data.originNodeId, parsed.data.seatId, parsed.data.accessible === "1", parsed.data.preference);
    return c.json({ route });
  } catch (error) {
    if (error instanceof Error && !("code" in error)) return c.json({ error: error.message }, 400);
    return routeError(c, error);
  }
});
