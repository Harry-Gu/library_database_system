import { Accessibility, Armchair, Clock3, LampDesk, PlugZap, RotateCcw, Sparkles, Sun, VolumeX } from "lucide-react";
import type { Floor, Seat, SeatRecommendation, ZoneAvailability } from "@contracts/library";
import { Toggle } from "./Toggle";

export interface SeatFilters { zoneId: number; power: boolean; window: boolean; lamp: boolean; accessible: boolean; quiet: boolean }

interface Props {
  floors: Floor[]; floorId: number; onFloor: (id: number) => void;
  date: string; start: string; duration: number;
  onDate: (value: string) => void; onStart: (value: string) => void; onDuration: (value: number) => void;
  filters: SeatFilters; onFilters: (filters: SeatFilters) => void;
  seats: Seat[]; available: number;
  availability: ZoneAvailability[];
  recommendations: SeatRecommendation[]; recommendLoading: boolean;
  onRecommend: () => void; onPickRecommendation: (item: SeatRecommendation) => void;
}

const ZONE_TYPE_LABEL = { quiet: "静音", general: "阅览", collaboration: "协作", digital: "数字" } as const;

export function FilterPanel(props: Props) {
  const { floors, floorId, onFloor, date, start, duration, onDate, onStart, onDuration, filters, onFilters, seats, available } = props;
  const { availability, recommendations, recommendLoading, onRecommend, onPickRecommendation } = props;
  const floor = floors.find((f) => f.floorId === floorId);
  const set = <K extends keyof SeatFilters>(key: K, value: SeatFilters[K]) => onFilters({ ...filters, [key]: value });
  const availabilityOf = (zoneId: number) => availability.find((item) => item.zoneId === zoneId);
  return (
    <aside className="left-panel" aria-label="座位筛选">
      <section className="panel-section">
        <div className="section-heading"><span>选择楼层</span><small>{floors.length} FLOORS</small></div>
        <div className="floor-list">
          {floors.map((item) => <button key={item.floorId} className={item.floorId === floorId ? "floor-button active" : "floor-button"} onClick={() => onFloor(item.floorId)} title={item.description}>
            <span className="floor-number">{item.levelNo}F</span>
            <span><strong>{item.name.split(" · ")[1]}</strong><small>{item.description}</small></span>
          </button>)}
        </div>
        {floor && <p className="floor-hours"><Clock3 size={12} />本层开放 {floor.effectiveOpen}–{floor.effectiveClose} · {floor.openTime ? "楼层独立设置" : "继承馆级时间"}</p>}
      </section>
      <section className="panel-section">
        <div className="section-heading"><span>预约时段</span><small>GMT+8</small></div>
        <label className="field-label">日期<input type="date" value={date} min={new Date().toISOString().slice(0, 10)} onChange={(e) => onDate(e.target.value)} /></label>
        <div className="time-grid">
          <label className="field-label">开始<select value={start} onChange={(e) => onStart(e.target.value)}>
            {Array.from({ length: 27 }, (_, i) => 8 + i / 2).map((hour) => {
              const value = `${String(Math.floor(hour)).padStart(2, "0")}:${hour % 1 ? "30" : "00"}`;
              return <option key={value} value={value}>{value}</option>;
            })}
          </select></label>
          <label className="field-label">时长<select value={duration} onChange={(e) => onDuration(Number(e.target.value))}>
            {[60, 90, 120, 150, 180, 240].map((v) => <option key={v} value={v}>{v / 60} 小时{v % 60 ? ` ${v % 60} 分` : ""}</option>)}
          </select></label>
        </div>
      </section>
      <section className="panel-section">
        <div className="section-heading"><span>座位偏好</span><button className="text-button" onClick={() => onFilters({ zoneId: 0, power: false, window: false, lamp: false, accessible: false, quiet: false })}><RotateCcw size={13} />重置</button></div>
        <label className="field-label">功能区域<select value={filters.zoneId} onChange={(e) => set("zoneId", Number(e.target.value))}>
          <option value={0}>全部区域</option>
          {floor?.zones.map((z) => {
            const a = availabilityOf(z.zoneId);
            return <option key={z.zoneId} value={z.zoneId}>{z.name} · {z.isQuiet ? "静音" : "可交流"}{a ? ` · 余 ${a.freeSeats}/${a.totalSeats}` : ""}</option>;
          })}
        </select></label>
        <div className="zone-availability">
          {floor?.zones.map((zone) => {
            const a = availabilityOf(zone.zoneId);
            const ratio = a && a.totalSeats ? a.bookedSeats / a.totalSeats : 0;
            return <div className="zone-availability-item" key={zone.zoneId} title={zone.description}>
              <div className="zone-availability-head">
                <strong>{zone.name}<i className={`zone-type-tag type-${zone.zoneType}`}>{ZONE_TYPE_LABEL[zone.zoneType]}</i></strong>
                <span>{a ? `余 ${a.freeSeats} / ${a.totalSeats}` : "—"}</span>
              </div>
              <div className="zone-occupancy" role="img" aria-label={`${zone.name}时段占用率 ${Math.round(ratio * 100)}%`}><i style={{ width: `${Math.round(ratio * 100)}%` }} /></div>
              <small>{zone.description}</small>
            </div>;
          })}
        </div>
        <div className="toggle-grid">
          <Toggle checked={filters.power} onChange={(v) => set("power", v)} label="电源" icon={<PlugZap size={13} />} />
          <Toggle checked={filters.window} onChange={(v) => set("window", v)} label="靠窗" icon={<Sun size={13} />} />
          <Toggle checked={filters.lamp} onChange={(v) => set("lamp", v)} label="台灯" icon={<LampDesk size={13} />} />
          <Toggle checked={filters.accessible} onChange={(v) => set("accessible", v)} label="无障碍" icon={<Accessibility size={13} />} />
          <Toggle checked={filters.quiet} onChange={(v) => set("quiet", v)} label="静音优先" icon={<VolumeX size={13} />} />
        </div>
      </section>
      <section className="panel-section">
        <div className="section-heading"><span>智能推荐</span><small>SQL SCORING</small></div>
        <p className="recommend-hint">由 recommend_seats() 按偏好匹配度与区域空闲率排序，无障碍作为硬约束。</p>
        <button className="recommend-button" disabled={recommendLoading} onClick={onRecommend}>
          <Sparkles size={14} />{recommendLoading ? "正在计算推荐…" : "按当前偏好与时段推荐"}
        </button>
        {recommendations.length > 0 && <div className="recommend-list">
          {recommendations.map((item) => <button key={item.seatId} className="recommend-item" onClick={() => onPickRecommendation(item)}>
            <strong>{item.seatCode}<small>{item.levelNo}F · {item.zoneName}</small></strong>
            <span>匹配 {item.matchedPreferences} 项 · 区余 {item.zoneFree}/{item.zoneTotal}</span>
          </button>)}
        </div>}
      </section>
      <section className="panel-section legend-section">
        <div className="section-heading"><span>当前结果</span><small><Armchair size={12} /> {available}/{seats.length} 可用</small></div>
        <div className="seat-legend"><span><i className="available" />可预约</span><span><i className="reserved" />已预约</span><span><i className="occupied" />使用中</span><span><i className="maintenance" />维护/停用</span></div>
      </section>
    </aside>
  );
}
