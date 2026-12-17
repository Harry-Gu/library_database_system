import type { Context } from "hono";

export function routeError(c: Context, error: unknown): Response {
  const e = error as { code?: string; message?: string; constraint?: string };
  if (e.code === "P7001") return c.json({ error: e.message, code: "CREDIT_RESTRICTED" }, 403);
  if (e.code === "23P01") {
    const message = e.constraint === "reservation_no_user_overlap"
      ? "你在该时段已有其他预约，请选择其他时间。"
      : "该座位在所选时段已被预约，请选择其他座位或时段。";
    return c.json({ error: message, code: "OVERLAP" }, 409);
  }
  if (e.code === "23503") return c.json({ error: "存在关联业务记录，不能删除该数据。" }, 409);
  if (e.code === "23505") return c.json({ error: "编号或账号已存在，请更换后重试。" }, 409);
  if (e.code === "P0001" || e.code === "23514") {
    return c.json({ error: e.message || "数据不符合业务约束" }, 400);
  }
  throw error;
}

export const asNumber = (value: unknown): number => Number(value);
export const asBoolean = (value: unknown): boolean => value === true || value === "true";
