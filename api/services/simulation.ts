import { sql } from "../statements";
import type { DbAdapter } from "../db";
import type { SimulationEvent } from "../../contracts/library";

function mulberry32(seed: number) {
  return () => {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  const u = Math.max(1e-9, rng()); const v = Math.max(1e-9, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function shanghaiTomorrow(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const base = new Date(`${parts}T00:00:00+08:00`);
  return new Date(base.getTime() + 86400_000).toISOString().slice(0, 10);
}

export async function runSimulation(db: DbAdapter, count: number, seed: number): Promise<SimulationEvent[]> {
  const rng = mulberry32(seed >>> 0);
  const events: SimulationEvent[] = [];
  let logicalTime = new Date();
  const usersResult = await db.query<{ user_id: number; display_name: string }>(
    sql.simUsers,
  );
  const users = usersResult.rows;
  if (!users.length) throw new Error("没有可用于模拟的读者");

  for (let i = 0; i < count; i++) {
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Shanghai", hour: "2-digit", hour12: false }).format(logicalTime));
    const lambda = (hour >= 9 && hour <= 11) || (hour >= 14 && hour <= 17) || (hour >= 19 && hour <= 21) ? 0.46 : 0.20;
    const delayMinutes = -Math.log(Math.max(1e-9, 1 - rng())) / lambda;
    logicalTime = new Date(logicalTime.getTime() + delayMinutes * 60_000);
    let event: SimulationEvent;
    try {
      const reserved = await db.query<{ reservation_id: number; user_id: number; seat_code: string; starts_at: Date }>(
        sql.simReserved,
      );
      const checked = await db.query<{ reservation_id: number; user_id: number; seat_code: string; check_in_at: Date; ends_at: Date }>(
        sql.simChecked,
      );
      const choice = rng();
      if (choice < 0.13 && reserved.rows.length) {
        const r = reserved.rows[Math.floor(rng() * reserved.rows.length)];
        await db.query(sql.cancel, [r.reservation_id, r.user_id, new Date(r.starts_at.getTime() - 30 * 60_000)]);
        event = { operation: "cancel", message: `读者取消了 ${r.seat_code} 的预约`, delayMinutes, simulatedAt: logicalTime.toISOString() };
      } else if (choice < 0.34 && reserved.rows.length) {
        const r = reserved.rows[Math.floor(rng() * reserved.rows.length)];
        await db.query(sql.checkIn, [r.reservation_id, r.user_id, new Date(r.starts_at.getTime() + 5 * 60_000)]);
        event = { operation: "check_in", message: `${r.seat_code} 已完成签到`, delayMinutes, simulatedAt: logicalTime.toISOString() };
      } else if (choice < 0.49 && checked.rows.length) {
        const r = checked.rows[Math.floor(rng() * checked.rows.length)];
        const proposed = new Date(r.check_in_at.getTime() + (45 + Math.floor(rng() * 60)) * 60_000);
        const at = new Date(Math.min(proposed.getTime(), r.ends_at.getTime() - 60_000));
        await db.query(sql.checkOut, [r.reservation_id, r.user_id, at]);
        event = { operation: "check_out", message: `${r.seat_code} 已签退并释放`, delayMinutes, simulatedAt: logicalTime.toISOString() };
      } else if (choice < 0.53) {
        const seats = await db.query<{ seat_id: number; seat_code: string }>(
          sql.reportable,
        );
        if (!seats.rows.length) {
          events.push({ operation: "conflict", message: "无可报修座位", delayMinutes, simulatedAt: logicalTime.toISOString() });
          continue;
        }
        const seat = seats.rows[Math.floor(rng() * seats.rows.length)];
        const reporter = users[Math.floor(rng() * users.length)];
        await db.query(sql.report,
          [seat.seat_id, reporter.user_id, "设备使用异常", "模拟读者上报插座或座椅异常，等待馆员复核。", rng() > 0.75 ? "high" : "medium"]);
        event = { operation: "maintenance", message: `${seat.seat_code} 新增一条维护工单`, delayMinutes, simulatedAt: logicalTime.toISOString() };
      } else {
        const user = users[Math.min(users.length - 1, Math.floor(Math.pow(rng(), 1.65) * users.length))];
        const preferPower = rng() < 0.58;
        const date = shanghaiTomorrow();
        const start = new Date(new Date(`${date}T08:00:00+08:00`).getTime() + Math.floor(rng() * 20) * 30 * 60_000);
        const duration = Math.max(60, Math.min(240, Math.round((120 + normal(rng) * 35) / 30) * 30));
        const end = new Date(start.getTime() + duration * 60_000);
        const candidates = await db.query<{ seat_id: number; seat_code: string }>(
          sql.candidates,
          [start, end, preferPower],
        );
        if (!candidates.rows.length) {
          event = { operation: "conflict", message: "所选时段暂无满足偏好的空座", delayMinutes, simulatedAt: logicalTime.toISOString() };
        } else {
          const seat = candidates.rows[Math.floor(rng() * candidates.rows.length)];
          await db.query(sql.createReservation,
            [user.user_id, seat.seat_id, start, end, "simulation"]);
          event = { operation: "reserve", message: `${user.display_name} 预约 ${seat.seat_code} · ${duration} 分钟`, delayMinutes, simulatedAt: logicalTime.toISOString() };
        }
      }
    } catch (error) {
      const e = error as { code?: string; message?: string };
      if (e.code !== "23P01" && e.code !== "P0001") throw error;
      event = { operation: "conflict", message: e.code === "23P01" ? "并发时段冲突，已改选其他座位" : (e.message || "操作未满足业务规则"), delayMinutes, simulatedAt: logicalTime.toISOString() };
    }
    events.push(event);
  }
  return events;
}
