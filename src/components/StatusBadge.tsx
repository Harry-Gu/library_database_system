import type { ReservationStatus, SeatStatus } from "@contracts/library";

const seatLabels: Record<SeatStatus, string> = { available: "可预约", reserved: "已预约", occupied: "使用中", maintenance: "维护中", disabled: "已停用", unbookable: "时段不可约" };
const reservationLabels: Record<ReservationStatus, string> = { reserved: "待使用", checked_in: "使用中", completed: "已完成", cancelled: "已取消", expired: "已过期" };

export function SeatBadge({ status }: { status: SeatStatus }) {
  return <span className={`status-badge seat-${status}`}><i />{seatLabels[status]}</span>;
}

export function ReservationBadge({ status }: { status: ReservationStatus }) {
  return <span className={`status-badge reservation-${status}`}><i />{reservationLabels[status]}</span>;
}
