import { Accessibility, Check, Footprints, LocateFixed, Navigation, Pause, Play, Route } from "lucide-react";
import type { Floor, NavNode, NavigationRoute, Reservation, RoutePreference, Seat } from "@contracts/library";
import { Toggle } from "./Toggle";

interface ControlProps {
  floors: Floor[]; originFloorId: number; onOriginFloor: (id: number) => void;
  nodes: NavNode[]; originNodeId: number | null; onOrigin: (id: number) => void;
  accessible: boolean; onAccessible: (value: boolean) => void;
  preference: RoutePreference; onPreference: (value: RoutePreference) => void;
  reservations: Reservation[]; selectedSeat: Seat | null;
  targetSeatId: number | null; onTarget: (id: number) => void;
  onCompute: () => void; loading: boolean;
}

export function NavigationControls(props: ControlProps) {
  const { floors, originFloorId, onOriginFloor, nodes, originNodeId, onOrigin, accessible, onAccessible, preference, onPreference, reservations, selectedSeat, targetSeatId, onTarget, onCompute, loading } = props;
  const origins = nodes.filter((n) => n.kind !== "corridor");
  const incompatibleOrigin = accessible ? nodes.find((node) => node.nodeId === originNodeId && !node.accessible) : undefined;
  const active = reservations.filter((r) => ["reserved", "checked_in"].includes(r.status));
  return <aside className="left-panel navigation-controls">
    <section className="panel-section"><div className="section-heading"><span>当前位置</span><small>MANUAL FIX</small></div>
      <label className="field-label">所在楼层<select value={originFloorId} onChange={(e) => onOriginFloor(Number(e.target.value))}>{floors.map((f) => <option key={f.floorId} value={f.floorId}>{f.name}</option>)}</select></label>
      <div className="origin-list">{origins.map((node) => {
        const unavailable = accessible && !node.accessible;
        return <button key={node.nodeId} className={`${node.nodeId === originNodeId ? "origin-button active" : "origin-button"}${unavailable ? " unavailable" : ""}`} disabled={unavailable} title={unavailable ? "该节点不属于无障碍起点" : `从${node.name}出发`} onClick={() => onOrigin(node.nodeId)}><LocateFixed size={15} /><span>{node.name}{unavailable && <small>非无障碍起点</small>}</span>{node.nodeId === originNodeId && <Check size={14} />}</button>;
      })}</div>
      {incompatibleOrigin && <p className="route-conflict">{incompatibleOrigin.name}不能作为无障碍起点。请选择其他起点，或关闭“仅使用无障碍通道”。</p>}
      <p className="micro-copy">室内定位采用预设位置点，不读取设备 GPS 或蓝牙。</p>
    </section>
    <section className="panel-section"><div className="section-heading"><span>目的地</span><small>DESTINATION</small></div>
      <label className="field-label">前往座位<select value={targetSeatId || ""} onChange={(e) => onTarget(Number(e.target.value))}>
        {!active.length && !selectedSeat && <option value="">暂无可用目的地</option>}
        {active.map((r) => <option key={r.reservationId} value={r.seatId}>{r.seatCode} · 我的预约</option>)}
        {selectedSeat && !active.some((r) => r.seatId === selectedSeat.seatId) && <option value={selectedSeat.seatId}>{selectedSeat.seatCode} · 当前选中</option>}
      </select></label>
      <Toggle checked={accessible} onChange={onAccessible} label="仅使用无障碍通道" icon={<Accessibility size={14} />} />
      <label className="field-label route-preference">跨层方式<select value={accessible ? "elevator" : preference} disabled={accessible} onChange={(event) => onPreference(event.target.value as RoutePreference)}><option value="auto">智能推荐 · 按预计耗时</option><option value="elevator">优先电梯</option><option value="stairs">步行楼梯</option></select></label>
      <p className="micro-copy">{accessible ? "无障碍路线固定使用电梯，并过滤楼梯及不可通行边。" : "智能推荐会比较平面步行、候梯与爬楼耗时；也可手动指定跨层方式。"}</p>
    </section>
    <button className="primary-button nav-compute" onClick={onCompute} disabled={!originNodeId || !targetSeatId || loading || Boolean(incompatibleOrigin)}><Route size={17} />{loading ? "正在计算最短路径…" : "生成 3D 导航路线"}</button>
  </aside>;
}

interface DetailProps {
  route: NavigationRoute | null; segmentIndex: number; onSegment: (index: number) => void;
  navigating: boolean; finished: boolean; onToggle: () => void;
}
export function NavigationDetails({ route, segmentIndex, onSegment, navigating, finished, onToggle }: DetailProps) {
  return <aside className="right-panel navigation-details"><div className="section-heading"><span>路线指引</span><small>TURN BY TURN</small></div>
    {!route ? <div className="empty-seat"><Navigation size={35} /><strong>准备出发</strong><p>在左侧确认当前位置与预约座位，然后生成路线。</p></div> : <>
      <div className="route-metrics"><div><strong>{route.totalDistanceM.toFixed(0)}<small> m</small></strong><span>路线总长度</span></div><div><strong>{Math.max(1, Math.ceil(route.estimatedSeconds / 60))}<small> min</small></strong><span>预计用时</span></div></div>
      {route.segments.length > 1 && <div className="segment-switch">{route.segments.map((segment, i) => <button key={segment.floorId} className={`${i === segmentIndex ? "active" : ""}${finished ? " completed" : ""}`} onClick={() => onSegment(i)}><span>{i === 0 ? "起点楼层" : "目标楼层"}</span><strong>{segment.floorName.split(" · ")[0]}</strong></button>)}</div>}
      {route.transition && <div className={`transition-card ${finished ? "completed" : ""}`}><Route size={16} /><div><small>{route.transition.kind === "elevator" ? "电梯跨层" : "楼梯跨层"} · 竖向 {route.transition.verticalDistanceM.toFixed(1)} 米</small><strong>{route.transition.instruction}</strong><span>{finished ? "跨层路段已完成" : `预计 ${route.transition.estimatedSeconds} 秒，播放时自动进入下一路段`}</span></div></div>}
      <div className="current-instruction"><Navigation size={20} /><div><small>{finished ? "导航完成" : "当前路段"}</small><strong>{finished ? "已到达目标座位" : route.segments[segmentIndex]?.instruction}</strong><span>{finished ? "请按时签到" : `${route.segments[segmentIndex]?.distanceM.toFixed(1)} 米`}</span></div></div>
      <ol className="route-steps">{route.steps.map((step, i) => <li key={step}><span>{i + 1}</span><p>{step}</p></li>)}</ol>
      <button className="primary-button" onClick={onToggle}>{navigating ? <Pause size={17} /> : <Play size={17} />}{navigating ? "暂停引导动画" : finished ? "重新播放导航" : "开始连续引导"}</button>
      <div className="navigation-note"><Footprints size={16} /><p>整条路线同时显示在三层场景中，亮色为当前路段。播放会经过竖向连接并自动切换楼层，也可点击上方路段手动查看。</p></div>
    </>}
  </aside>;
}
