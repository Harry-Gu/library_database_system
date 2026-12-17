import { sql } from "../statements";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import { getDb } from "../db";
import { SESSION_COOKIE, signSession } from "../security";
import { routeError } from "./helpers";
import type { SessionUser } from "../../contracts/library";

export const authRoutes = new Hono();

authRoutes.post("/login", async (c) => {
  try {
    const parsed = z.object({ account: z.string().min(1), password: z.string().min(1) }).safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: "请输入账号和密码" }, 400);
    const db = await getDb();
    const result = await db.query<{ user_id: number; account: string; display_name: string; role: "reader" | "admin" }>(
      sql.authenticate, [parsed.data.account, parsed.data.password],
    );
    const row = result.rows[0];
    if (!row) return c.json({ error: "账号或密码不正确，或账号已停用" }, 401);
    const user: SessionUser = {
      userId: Number(row.user_id), account: row.account,
      displayName: row.display_name, role: row.role,
    };
    const token = signSession(user);
    setCookie(c, SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      maxAge: 7 * 24 * 3600,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "None" : "Lax",
    });
    return c.json({ token, user });
  } catch (error) { return routeError(c, error); }
});
