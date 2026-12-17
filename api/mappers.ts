import type { Reservation, Seat } from "../contracts/library";

export function mapSeat(row: Record<string, unknown>): Seat {
  return {
    seatId: Number(row.seat_id), seatCode: String(row.seat_code),
    zoneId: Number(row.zone_id), zoneName: String(row.zone_name),
    zoneType: row.zone_type as Seat["zoneType"],
    x: Number(row.x), y: Number(row.y),
    hasPower: Boolean(row.has_power), nearWindow: Boolean(row.near_window),
    hasLamp: Boolean(row.has_lamp), accessible: Boolean(row.accessible),
    operationalStatus: row.operational_status as Seat["operationalStatus"],
    bookingStatus: row.booking_status as Seat["bookingStatus"],
    displayStatus: row.display_status as Seat["displayStatus"],
  };
}

export function mapReservation(row: Record<string, unknown>): Reservation {
  return {
    reservationId: Number(row.reservation_id), userId: Number(row.user_id),
    displayName: String(row.display_name), seatId: Number(row.seat_id), seatCode: String(row.seat_code),
    zoneName: String(row.zone_name), floorId: Number(row.floor_id), levelNo: Number(row.level_no),
    floorName: String(row.floor_name), startsAt: new Date(String(row.starts_at)).toISOString(),
    endsAt: new Date(String(row.ends_at)).toISOString(), status: row.status as Reservation["status"],
    source: row.source as Reservation["source"],
    checkInAt: row.check_in_at ? new Date(String(row.check_in_at)).toISOString() : null,
    checkOutAt: row.check_out_at ? new Date(String(row.check_out_at)).toISOString() : null,
  };
}
