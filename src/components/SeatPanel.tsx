import { CreditNotice } from "./Credit";
import { useEffect, useState } from "react";
import { Accessibility, Armchair, ArrowUpRight, CalendarCheck, LampDesk, MapPin, PlugZap, Sun, Wrench, X } from "lucide-react";
import type { Reservation, Seat, SessionUser, UserCredit } from "@contracts/library";
import { SeatBadge } from "./StatusBadge";
import { formatDay, formatTime } from "../lib/time";

interface Props {
  credit: UserCredit;
  seat: Seat | null; seats: Seat[]; onSelect: (id: number) => void;
  start: string; end: string; reservations: Reservation[]; user: SessionUser;
  busy: boolean; onReserve: () => void; onNavigate: (seatId: number) => void;
  onReport: (title: string, description: string) => Promise<void>;
  onSeatStatus: (seatId: number, status: string) => Promise<void>;
}

export function SeatPanel({ credit, seat, seats, onSelect, start, end, reservations, user, busy, onReserve, onNavigate, onReport, onSeatStatus }: Props) {
  const [reportOpen, setReportOpen] = useState(false);
  const [title, setTitle] = useState(""); const [description, setDescription] = useState("");
  const ownBooking = reservations.find((r) => r.seatId === seat?.seatId && ["reserved", "checked_in"].includes(r.status) && new Date(r.startsAt) < new Date(end) && new Date(r.endsAt) > new Date(start));
  useEffect(() => {
    if (!reportOpen) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setReportOpen(false); };
    window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close);
  }, [reportOpen]);
  return (
    <aside className="right-panel" aria-label="座位详情与预约">
      <div className="section-heading"><span>座位详情</span><small>SEAT INSPECTOR</small></div>
      <label className="field-label seat-picker">快速定位座位
        <select value={seat?.seatId || ""} onChange={(e) => onSelect(Number(e.target.value))}>
          <option value="" disabled>请选择座位</option>
          {seats.map((s) => <option key={s.seatId} value={s.seatId}>{s.seatCode} · {s.displayStatus === "available" ? "可预约" : "不可预约"}</option>)}
        </select>
      </label>
      {!seat ? <div className="empty-seat"><Armchair size={34} /><strong>选择一把座椅</strong><p>点击中央 3D 模型，或使用上方列表。</p></div> : <>
        <div className="seat-identity">
          <div><span className="seat-kicker">{seat.zoneName} / {seat.zoneType.toUpperCase()}</span><h2>{seat.seatCode}</h2></div>
          <SeatBadge status={seat.displayStatus} />
        </div>
        <div className="facility-list">
          <span className={seat.hasPower ? "present" : ""}><PlugZap />{seat.hasPower ? "独立电源" : "无电源"}</span>
          <span className={seat.nearWindow ? "present" : ""}><Sun />{seat.nearWindow ? "靠窗采光" : "非靠窗"}</span>
          <span className={seat.hasLamp ? "present" : ""}><LampDesk />{seat.hasLamp ? "阅读台灯" : "无台灯"}</span>
          <span className={seat.accessible ? "present" : ""}><Accessibility />{seat.accessible ? "无障碍座位" : "标准座位"}</span>
        </div>
        <div className="booking-window">
          <CalendarCheck size={18} /><div><small>所选预约时段</small><strong>{formatDay(start)}</strong><span>{formatTime(start)}—{formatTime(end)}</span></div>
        </div>
        {ownBooking && <div className="own-booking-note"><MapPin size={16} />这是你的{ownBooking.status === "checked_in" ? "当前" : "待使用"}预约</div>}
        <CreditNotice compact credit={credit} />
        {!credit.canReserve ? <button className="primary-button" disabled>暂不可新建预约</button> : seat.displayStatus === "available" ? <button className="primary-button" disabled={busy} onClick={onReserve}>
          <CalendarCheck size={17} />{busy ? "正在写入数据库…" : "确认预约此座位"}<ArrowUpRight size={16} />
        </button> : <button className="primary-button" disabled>{seat.displayStatus === "reserved" ? "该时段已被预约" : seat.displayStatus === "occupied" ? "该时段正在使用" : seat.displayStatus === "unbookable" ? "请调整预约时间或时长" : "座位暂不可预约"}</button>}
        <div className="secondary-actions">
          <button onClick={() => onNavigate(seat.seatId)}><MapPin size={15} />导航到此处</button>
          <button onClick={() => setReportOpen(true)}><Wrench size={15} />报修</button>
        </div>
        {user.role === "admin" && <div className="admin-seat-control"><label className="field-label">馆员维护座位状态
          <select value={seat.operationalStatus} onChange={(e) => void onSeatStatus(seat.seatId, e.target.value)}>
            <option value="available">开放使用</option><option value="maintenance">维护中</option><option value="disabled">停用</option>
          </select></label></div>}
        <p className="panel-footnote">预约写入 PostgreSQL 事务；若时段发生并发冲突，数据库会拒绝并提示重新选择。</p>
      </>}
      {reportOpen && seat && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setReportOpen(false); }}>
        <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="report-title">
          <button className="icon-button dialog-close" aria-label="关闭报修窗口" onClick={() => setReportOpen(false)}><X size={18} /></button>
          <span className="seat-kicker">MAINTENANCE</span><h2 id="report-title">上报 {seat.seatCode} 设备问题</h2>
          <p>提交后座位暂停开放，该座位所有未签到预约将被取消。</p>
          <form onSubmit={async (e) => { e.preventDefault(); await onReport(title, description); setReportOpen(false); setTitle(""); setDescription(""); }}>
            <label className="field-label">问题标题<input autoFocus required minLength={2} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：阅读灯不亮" /></label>
            <label className="field-label">详细描述<textarea required minLength={4} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="请说明故障现象，便于馆员处理" /></label>
            <button className="primary-button" type="submit" disabled={busy}><Wrench size={16} />提交维护工单</button>
          </form>
        </div>
      </div>}
    </aside>
  );
}
