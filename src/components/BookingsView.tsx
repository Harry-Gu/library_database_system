import { CreditNotice } from "./Credit";
import { useState } from "react";
import { ArrowRight, CalendarDays, Check, Clock3, LogIn, LogOut, MapPin, Trash2, X } from "lucide-react";
import type { Reservation, UserCredit } from "@contracts/library";
import { ReservationBadge } from "./StatusBadge";
import { formatDay, formatTime, timeUntil } from "../lib/time";

interface Props {
  credit: UserCredit;
  reservations: Reservation[]; busyId: number | null;
  onAction: (id: number, action: "cancel" | "check-in" | "check-out") => void;
  onNavigate: (seatId: number) => void; onBrowse: () => void;
}

export function BookingsView({ credit, reservations, busyId, onAction, onNavigate, onBrowse }: Props) {
  const [tab, setTab] = useState<"upcoming" | "history">("upcoming");
  const upcoming = reservations.filter((r) => ["reserved", "checked_in"].includes(r.status));
  const history = reservations.filter((r) => !["reserved", "checked_in"].includes(r.status));
  const list = tab === "upcoming" ? upcoming : history;
  return (
    <section className="booking-page">
      <div className="workspace-title"><div><span className="seat-kicker">MY LIBRARY</span><h1>我的预约</h1><p>管理到馆前的预约，以及到馆后的签到与签退。</p></div><button className="primary-button compact" onClick={onBrowse}>预约新座位<ArrowRight size={16} /></button></div>
      <CreditNotice credit={credit} />
      <div className="tab-list" role="tablist"><button role="tab" aria-selected={tab === "upcoming"} className={tab === "upcoming" ? "active" : ""} onClick={() => setTab("upcoming")}>待使用 <span>{upcoming.length}</span></button><button role="tab" aria-selected={tab === "history"} className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>历史记录 <span>{history.length}</span></button></div>
      <div className="reservation-list">
        {!list.length && <div className="empty-state"><CalendarDays size={38} /><h2>{tab === "upcoming" ? "暂时没有待使用的预约" : "还没有历史记录"}</h2><p>{tab === "upcoming" ? "从 3D 楼层图选择一个合适的位置。" : "完成、取消或过期的预约会保留在这里。"}</p>{tab === "upcoming" && <button onClick={onBrowse}>前往选座</button>}</div>}
        {list.map((r) => {
          const now = Date.now(); const start = new Date(r.startsAt).getTime(); const end = new Date(r.endsAt).getTime();
          const canCheckIn = now >= start - 15 * 60_000 && now < Math.min(end, start + 15 * 60_000);
          return <article className="reservation-row" key={r.reservationId}>
            <div className="reservation-seat"><span>{r.floorName}</span><h2>{r.seatCode}</h2><small>{r.zoneName} · #{String(r.reservationId).padStart(5, "0")}</small></div>
            <div className="reservation-time"><strong>{formatDay(r.startsAt)}</strong><span>{formatTime(r.startsAt)}—{formatTime(r.endsAt)}</span><small>{r.status === "reserved" ? timeUntil(r.startsAt) : r.status === "checked_in" ? `已于 ${r.checkInAt ? formatTime(r.checkInAt) : "—"} 签到` : r.status === "completed" ? `使用 ${r.checkInAt && r.checkOutAt ? Math.round((new Date(r.checkOutAt).getTime() - new Date(r.checkInAt).getTime()) / 60000) : "—"} 分钟` : "记录已归档"}</small></div>
            <div className="reservation-state"><ReservationBadge status={r.status} /></div>
            <div className="reservation-actions">
              {["reserved", "checked_in"].includes(r.status) && <button onClick={() => onNavigate(r.seatId)}><MapPin size={15} />导航</button>}
              {r.status === "reserved" && <button disabled={!canCheckIn || busyId === r.reservationId} title={!canCheckIn ? "仅开始前 15 分钟至开始后不足 15 分钟可签到" : "签到"} onClick={() => onAction(r.reservationId, "check-in")}><LogIn size={15} />{busyId === r.reservationId ? "处理中" : "签到"}</button>}
              {r.status === "checked_in" && <button onClick={() => onAction(r.reservationId, "check-out")}><LogOut size={15} />签退</button>}
              {r.status === "reserved" && <button className="danger-link" onClick={() => { if (window.confirm(`确定取消 ${r.seatCode} 的预约吗？时段会立即释放。`)) onAction(r.reservationId, "cancel"); }}><X size={15} />取消</button>}
            </div>
          </article>;
        })}
      </div>
    </section>
  );
}

export function BookingPolicy() {
  return <aside className="right-panel policy-panel"><div className="section-heading"><span>使用规则</span><small>GOOD TO KNOW</small></div>
    <div className="policy-item"><LogIn /><div><strong>签到窗口</strong><p>预约开始前 15 分钟开放签到，开始后满 15 分钟未签到将自动释放。</p></div></div>
    <div className="policy-item"><LogOut /><div><strong>离馆签退</strong><p>提前签退立即释放座位，到预约结束时间自动签退。</p></div></div>
    <div className="policy-item"><X /><div><strong>灵活取消</strong><p>待使用预约可取消；已取消记录保留用于统计，不再占用时段。</p></div></div>
    <div className="policy-item"><Check /><div><strong>数据库保证</strong><p>有效预约不允许同座位或同读者的时间区间重叠。</p></div></div>
    <div className="policy-item"><Clock3 /><div><strong>分层开放时间</strong><p>一层大厅继承馆级 08:00–22:00；二层静音层 08:00–21:30；三层协作层 09:00–21:00，预约时自动校验。</p></div></div>
    <div className="policy-note"><Trash2 size={16} /><span>为保护使用记录，已有签到数据的预约不可直接删除。</span></div>
  </aside>;
}
