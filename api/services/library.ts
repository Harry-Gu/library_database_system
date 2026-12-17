import { sql } from "../statements";
import type { DbAdapter } from "../db";
import type { Floor, PlanPoint, Stats } from "../../contracts/library";

// GeoJSON Polygon 外环 → 平面点集；数据库中 SRID=0 的局部米制坐标直接映射。
function ringPoints(geojson: unknown): PlanPoint[] {
  if (!geojson) return [];
  const geometry = typeof geojson === "string" ? JSON.parse(geojson) : geojson;
  const ring = (geometry as { coordinates?: number[][][] })?.coordinates?.[0] || [];
  return ring.map(([x, y]) => ({ x: Number(x), y: Number(y) }));
}

export async function listFloors(db: DbAdapter): Promise<Floor[]> {
  const result = await db.query<Record<string, unknown>>(
    sql.floors,
  );
  const hhmm = (value: unknown) => value === null || value === undefined ? null : String(value).slice(0, 5);
  const floors = new Map<number, Floor>();
  for (const row of result.rows) {
    const id = Number(row.floor_id);
    if (!floors.has(id)) floors.set(id, {
      floorId: id, levelNo: Number(row.level_no), name: String(row.name), heightM: Number(row.height_m),
      description: String(row.description || ""),
      openTime: hhmm(row.open_time), closeTime: hhmm(row.close_time),
      effectiveOpen: String(row.effective_open).slice(0, 5), effectiveClose: String(row.effective_close).slice(0, 5),
      outline: ringPoints(row.outline_geo), atrium: row.atrium_geo ? ringPoints(row.atrium_geo) : null,
      zones: [],
    });
    if (row.zone_id) floors.get(id)!.zones.push({
      zoneId: Number(row.zone_id), name: String(row.zone_name),
      zoneType: row.zone_type as Floor["zones"][number]["zoneType"],
      maxBookingMinutes: Number(row.max_booking_minutes), isQuiet: Boolean(row.is_quiet),
      description: String(row.zone_description || ""),
      boundary: ringPoints(row.boundary_geo),
      labelX: Number(row.label_x), labelY: Number(row.label_y),
    });
  }
  return [...floors.values()];
}

export async function getStats(db: DbAdapter): Promise<Stats> {
  const [totals, daily, floors] = await Promise.all([
    db.query<Record<string, unknown>>(
      sql.totals,
    ),
    db.query<Record<string, unknown>>(
      sql.daily,
    ),
    db.query<Record<string, unknown>>(
      sql.floorStats,
    ),
  ]);
  const t = totals.rows[0];
  return {
    totalSeats: Number(t.total_seats), availableNow: Number(t.available_now),
    activeReservations: Number(t.active_reservations), openOrders: Number(t.open_orders),
    daily: daily.rows.reverse().map((r) => ({ date: String(r.date), reservations: Number(r.reservations), completed: Number(r.completed) })),
    floors: floors.rows.map((r) => ({ floorId: Number(r.floor_id), name: String(r.name), seats: Number(r.seats), occupied: Number(r.occupied), reservations: Number(r.reservations) })),
  };
}
