import { CreditManager } from "./Credit";
import { useEffect, useState } from "react";
import { Activity, Armchair, CalendarCheck, Clock3, Database, PlugZap, Plus, Save, Wrench, Accessibility } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Floor, Stats } from "@contracts/library";
import { Toggle } from "./Toggle";

export interface MaintenanceOrder {
  order_id: number; seat_id: number; seat_code: string; title: string; description: string;
  priority: "low" | "medium" | "high"; status: "open" | "in_progress" | "resolved" | "closed";
  created_at: string; reporter: string;
}

const orderStatus = { open: "待受理", in_progress: "处理中", resolved: "已解决", closed: "已关闭" };

export function AdminDashboard({ onChanged, stats, orders, onStatus }: { onChanged: () => Promise<void>; stats: Stats; orders: MaintenanceOrder[]; onStatus: (id: number, status: string) => void }) {
  const metrics = [
    { label: "座位总数", value: stats.totalSeats, suffix: "个", icon: Armchair },
    { label: "当前可用", value: stats.availableNow, suffix: "个", icon: Activity },
    { label: "有效预约", value: stats.activeReservations, suffix: "条", icon: CalendarCheck },
    { label: "待处理工单", value: stats.openOrders, suffix: "项", icon: Wrench },
  ];
  return <section className="admin-dashboard">
    <div className="workspace-title"><div><span className="seat-kicker">OPERATIONS</span><h1>馆内运营</h1><p>预约趋势、楼层使用与维护工单一同呈现。</p></div><span className="live-label"><i />数据已连接</span></div>
    <div className="metric-grid">{metrics.map((m) => <div className="metric" key={m.label}><m.icon size={19} /><span>{m.label}</span><strong>{m.value}<small>{m.suffix}</small></strong></div>)}</div>
    <div className="chart-grid">
      <div className="chart-block"><div className="section-heading"><span>近 14 天预约</span><small>DAILY ACTIVITY</small></div><div className="chart-canvas"><ResponsiveContainer width="100%" height="100%"><AreaChart data={stats.daily} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}><defs><linearGradient id="reservations" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#b79736" stopOpacity={0.45} /><stop offset="100%" stopColor="#b79736" stopOpacity={0.02} /></linearGradient></defs><CartesianGrid stroke="#ded9ce" vertical={false} /><XAxis dataKey="date" tickFormatter={(v) => v.slice(5)} tick={{ fontSize: 11, fill: "#6e6a62" }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#6e6a62" }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: "#fdfaf6", border: "1px solid #d8d2c6", borderRadius: 8 }} labelFormatter={(v) => `日期：${v}`} /><Area type="monotone" dataKey="reservations" name="预约数" stroke="#8e7427" strokeWidth={2} fill="url(#reservations)" /></AreaChart></ResponsiveContainer></div></div>
      <div className="chart-block"><div className="section-heading"><span>楼层使用对比</span><small>BY FLOOR</small></div><div className="chart-canvas"><ResponsiveContainer width="100%" height="100%"><BarChart data={stats.floors} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}><CartesianGrid stroke="#ded9ce" vertical={false} /><XAxis dataKey="name" tickFormatter={(v) => v.slice(0, 2)} tick={{ fontSize: 11, fill: "#6e6a62" }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#6e6a62" }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: "#fdfaf6", border: "1px solid #d8d2c6", borderRadius: 8 }} /><Bar dataKey="reservations" name="近 7 天预约" fill="#4f7c6b" radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
    </div>
    <CreditManager onChanged={onChanged} />
    <div className="maintenance-block"><div className="section-heading"><span>维护工单</span><small>{orders.length} RECORDS</small></div>
      <div className="maintenance-table" role="table" aria-label="维护工单列表"><div className="maintenance-head" role="row"><span>座位 / 问题</span><span>报修人</span><span>优先级</span><span>处理状态</span></div>
        {orders.map((order) => <div className="maintenance-row" role="row" key={order.order_id}><div><strong>{order.seat_code} · {order.title}</strong><small>{order.description}</small></div><span>{order.reporter}</span><span className={`priority-${order.priority}`}>{order.priority === "high" ? "高" : order.priority === "medium" ? "中" : "低"}</span><select aria-label={`更新 ${order.seat_code} 工单状态`} value={order.status} onChange={(e) => onStatus(order.order_id, e.target.value)}>{Object.entries(orderStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>)}
      </div>
    </div>
  </section>;
}

export interface NewSeatInput { zoneId: number; seatCode: string; x: number; y: number; hasPower: boolean; accessible: boolean }
interface AdminSidebarProps {
  engine: string; postgis: string; floors: Floor[]; seatCount: number;
  onZone: (id: number, maxBookingMinutes: number, isQuiet: boolean) => Promise<void>;
  onFloor: (id: number, openTime: string | null, closeTime: string | null) => Promise<void>;
  onAddSeat: (input: NewSeatInput) => Promise<void>;
}
export function AdminSidebar({ engine, postgis, floors, seatCount, onZone, onFloor, onAddSeat }: AdminSidebarProps) {
  const zones = floors.flatMap((floor) => floor.zones.map((zone) => ({ ...zone, floorName: floor.name })));
  const [zoneId, setZoneId] = useState(zones[2]?.zoneId || zones[0]?.zoneId || 0);
  const [minutes, setMinutes] = useState(240); const [quiet, setQuiet] = useState(true);
  const [seatZoneId, setSeatZoneId] = useState(zoneId); const [code, setCode] = useState("");
  const [x, setX] = useState(6); const [y, setY] = useState(6); const [power, setPower] = useState(true); const [accessible, setAccessible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ruleFloorId, setRuleFloorId] = useState(floors[0]?.floorId || 0);
  const [inherit, setInherit] = useState(true);
  const [floorOpen, setFloorOpen] = useState("08:00"); const [floorClose, setFloorClose] = useState("22:00");
  useEffect(() => { const zone = zones.find((item) => item.zoneId === zoneId); if (zone) { setMinutes(zone.maxBookingMinutes); setQuiet(zone.isQuiet); } }, [zoneId, floors]);
  useEffect(() => {
    const floor = floors.find((item) => item.floorId === ruleFloorId);
    if (floor) {
      setInherit(floor.openTime === null);
      setFloorOpen(floor.openTime ?? floor.effectiveOpen); setFloorClose(floor.closeTime ?? floor.effectiveClose);
    }
  }, [ruleFloorId, floors]);
  const saveZone = async () => { setSaving(true); try { await onZone(zoneId, minutes, quiet); } finally { setSaving(false); } };
  const saveFloor = async () => {
    setSaving(true);
    try { await onFloor(ruleFloorId, inherit ? null : floorOpen, inherit ? null : floorClose); } finally { setSaving(false); }
  };
  const addSeat = async () => {
    setSaving(true);
    try { await onAddSeat({ zoneId: seatZoneId, seatCode: code, x, y, hasPower: power, accessible }); setCode(""); }
    finally { setSaving(false); }
  };
  return <aside className="left-panel admin-sidebar">
    <section className="panel-section"><div className="section-heading"><span>数据层状态</span><small>LIVE</small></div><Database size={28} strokeWidth={1.5} /><h3>{engine}</h3><p>业务操作通过参数化原生 SQL、函数与事务执行，不使用 ORM。</p><dl><div><dt>空间扩展</dt><dd>{postgis.split(" ")[0]}</dd></div><div><dt>业务实体</dt><dd>8</dd></div><div><dt>规范化</dt><dd>3NF</dd></div><div><dt>座位规模</dt><dd>3 层 / {seatCount} 座</dd></div></dl></section>
    <section className="panel-section"><div className="section-heading"><span>区域规则</span><small>ZONE POLICY</small></div>
      <label className="field-label">管理区域<select value={zoneId} onChange={(e) => setZoneId(Number(e.target.value))}>{zones.map((zone) => <option key={zone.zoneId} value={zone.zoneId}>{zone.floorName.split(" · ")[0]} · {zone.name}</option>)}</select></label>
      <label className="field-label admin-rule-field">最长预约<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[120, 180, 240, 300, 480].map((value) => <option key={value} value={value}>{value / 60} 小时</option>)}</select></label>
      <div className="admin-rule-toggle"><Toggle checked={quiet} onChange={setQuiet} label="安静研习区域" icon={<Armchair size={13} />} /></div>
      <button className="secondary-admin-button" disabled={!zoneId || saving} onClick={() => void saveZone()}><Save size={14} />保存区域规则</button>
    </section>
    <section className="panel-section"><div className="section-heading"><span>楼层开放时间</span><small>3-LEVEL INHERIT</small></div>
      <label className="field-label">管理楼层<select value={ruleFloorId} onChange={(e) => setRuleFloorId(Number(e.target.value))}>{floors.map((floor) => <option key={floor.floorId} value={floor.floorId}>{floor.name}</option>)}</select></label>
      <div className="admin-rule-toggle"><Toggle checked={inherit} onChange={setInherit} label="继承馆级开放时间" icon={<Clock3 size={13} />} /></div>
      {!inherit && <div className="time-grid">
        <label className="field-label">开放<input type="time" value={floorOpen} onChange={(e) => setFloorOpen(e.target.value)} /></label>
        <label className="field-label">闭馆<input type="time" value={floorClose} onChange={(e) => setFloorClose(e.target.value)} /></label>
      </div>}
      <p className="floor-rule-note">{inherit ? "当前生效：馆级开放时间（floor.open_time 为 NULL）。" : `当前生效：${floorOpen}–${floorClose}，create_reservation 通过 COALESCE 优先采用楼层时间。`}</p>
      <button className="secondary-admin-button" disabled={!ruleFloorId || saving} onClick={() => void saveFloor()}><Save size={14} />保存楼层时间</button>
    </section>
    <details className="admin-add-seat"><summary><Plus size={14} />新增座位</summary><div className="panel-section">
      <label className="field-label">所属区域<select value={seatZoneId} onChange={(e) => setSeatZoneId(Number(e.target.value))}>{zones.map((zone) => <option key={zone.zoneId} value={zone.zoneId}>{zone.floorName.split(" · ")[0]} · {zone.name}</option>)}</select></label>
      <label className="field-label admin-rule-field">座位编号<input required minLength={3} maxLength={30} value={code} onChange={(e) => setCode(e.target.value)} placeholder="例如 2F-E17" /></label>
      <div className="time-grid"><label className="field-label">X / 米<input type="number" min={0} max={26} step={0.5} value={x} onChange={(e) => setX(Number(e.target.value))} /></label><label className="field-label">Y / 米<input type="number" min={0} max={14} step={0.5} value={y} onChange={(e) => setY(Number(e.target.value))} /></label></div>
      <div className="admin-rule-toggle"><Toggle checked={power} onChange={setPower} label="独立电源" icon={<PlugZap size={13} />} /></div><div className="admin-rule-toggle"><Toggle checked={accessible} onChange={setAccessible} label="无障碍座位" icon={<Accessibility size={13} />} /></div>
      <button className="secondary-admin-button" disabled={code.trim().length < 3 || saving} onClick={() => void addSeat()}><Plus size={14} />写入座位</button>
    </div></details>
    <section className="panel-section"><div className="section-heading"><span>课程要点</span><small>CHECKLIST</small></div><ul className="feature-checklist"><li>GiST 时间区间排除约束</li><li>PostGIS KNN 与空间索引</li><li>预约状态机触发器</li><li>维护工单联动座位</li><li>存储过程与统计视图</li><li>区域余量函数与智能推荐</li><li>开放时间三级继承（COALESCE）</li><li>异构楼层与天井空间建模</li></ul></section>
  </aside>;
}
