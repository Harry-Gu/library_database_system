import admin from "../db/queries/admin.sql";
import auth from "../db/queries/auth.sql";
import library from "../db/queries/library.sql";
import navigation from "../db/queries/navigation.sql";
import reservations from "../db/queries/reservations.sql";
import simulation from "../db/queries/simulation.sql";
import system from "../db/queries/system.sql";

// 用固定名称绑定参数化语句。启动时校验清单，避免漏载或重复定义。
function statements<K extends string>(source: string, names: K[]): Record<K, string> {
  const parts = source.trim().split(/^-- name: (\w+)\s*$/m);
  const result = {} as Record<K, string>;
  for (let i = 1; i < parts.length; i += 2) {
    const key = parts[i] as K;
    if (!names.includes(key) || key in result || !parts[i + 1].trim()) {
      throw new Error(`Invalid SQL statement: ${key}`);
    }
    result[key] = parts[i + 1].trim();
  }
  for (const key of names) if (!result[key]) throw new Error(`Missing SQL statement: ${key}`);
  return result;
}

export const sql = {
  ...statements(admin, ["creditHistory", "orders", "updateOrder", "setSeatStatus", "addSeat", "updateZone", "updateFloor", "deleteReservation"]),
  ...statements(auth, ["authenticate"]),
  ...statements(library, ["credit", "userReservations", "postgisVersion", "floorSeats", "availability", "recommendations", "operations", "floors", "totals", "daily", "floorStats"]),
  ...statements(navigation, ["nodes", "edges", "approach", "floorName", "connector", "levels", "origin", "target"]),
  ...statements(reservations, ["reservationDetail", "createReservation", "report", "cancel", "checkIn", "checkOut"]),
  ...statements(simulation, ["simUsers", "simReserved", "simChecked", "reportable", "candidates"]),
  ...statements(system, ["begin", "commit", "rollback", "inspectSchema", "sweep", "reconcile"]),
};
