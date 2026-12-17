import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Role, SessionUser } from "../contracts/library";

export const SESSION_COOKIE = "library_atlas_session";
const secret = process.env.APP_SECRET || "local-demo-only-not-for-production";
const encode = (value: string) => Buffer.from(value).toString("base64url");

export function signSession(user: SessionUser): string {
  const payload = encode(JSON.stringify({ ...user, exp: Date.now() + 7 * 24 * 3600_000 }));
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifySession(token?: string): SessionUser | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const a = Buffer.from(signature); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, "base64url").toString()) as SessionUser & { exp: number };
    if (value.exp < Date.now()) return null;
    return { userId: Number(value.userId), account: value.account, displayName: value.displayName, role: value.role as Role };
  } catch { return null; }
}

export function currentUser(c: Context): SessionUser | null {
  const authorization = c.req.header("Authorization");
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
  // 部分托管网关会消费 Authorization；Cookie 与自定义头用于兼容此类部署环境。
  return verifySession(bearer)
    || verifySession(c.req.header("X-Session-Token"))
    || verifySession(getCookie(c, SESSION_COOKIE));
}

export function requireUser(c: Context): SessionUser | Response {
  const user = currentUser(c);
  return user || c.json({ error: "请先登录" }, 401);
}

export function requireAdmin(c: Context): SessionUser | Response {
  const user = currentUser(c);
  if (!user) return c.json({ error: "请先登录" }, 401);
  if (user.role !== "admin") return c.json({ error: "此操作需要馆员权限" }, 403);
  return user;
}
