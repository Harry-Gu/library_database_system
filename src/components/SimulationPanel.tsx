import { Activity, Bot, Play, Wrench } from "lucide-react";
import type { SimulationEvent } from "@contracts/library";
import { Toggle } from "./Toggle";
import { formatTime } from "../lib/time";

export interface OperationItem { kind: string; at: string; actor: string; action: string; target: string }
interface Props {
  seed: number; onSeed: (seed: number) => void; count: number; onCount: (count: number) => void;
  busy: boolean; onRun: () => void; live: boolean; onLive: (value: boolean) => void;
  events: SimulationEvent[]; operations: OperationItem[];
}

const operationLabel: Record<string, string> = { reserve: "预约", cancel: "取消", check_in: "签到", check_out: "签退", maintenance: "报修", conflict: "冲突" };
export function SimulationPanel({ seed, onSeed, count, onCount, busy, onRun, live, onLive, events, operations }: Props) {
  return <aside className="right-panel simulation-panel"><div className="section-heading"><span>读者行为模拟</span><small>POISSON PROCESS</small></div>
    <div className="simulation-intro"><Bot size={22} /><p>60 位模拟读者具有不同活跃度与座位偏好；预约时长采用截断正态分布。</p></div>
    <div className="simulation-form"><label className="field-label">随机种子<input type="number" value={seed} onChange={(e) => onSeed(Number(e.target.value))} /></label><label className="field-label">操作数量<select value={count} onChange={(e) => onCount(Number(e.target.value))}><option value={6}>6 次</option><option value={12}>12 次</option><option value={24}>24 次</option></select></label></div>
    <button className="primary-button" onClick={onRun} disabled={busy || live}><Play size={16} />{busy ? "正在执行真实 SQL…" : "生成一批随机操作"}</button>
    <div className="live-simulation"><Toggle checked={live} onChange={onLive} label="持续模拟（60 倍加速）" icon={<Activity size={13} />} /><small>相邻间隔 Δt = −ln(1−U)/λ；高峰 λ=0.46/min，平峰 λ=0.20/min。</small></div>
    {events.length > 0 && <div className="event-stream"><div className="section-heading"><span>本次事件</span><small>{events.length} EVENTS</small></div>{events.slice(-8).reverse().map((event, i) => <div className={`event-row event-${event.operation}`} key={`${event.simulatedAt}-${i}`}><span>{operationLabel[event.operation]}</span><p>{event.message}</p><small>+{event.delayMinutes.toFixed(2)} min</small></div>)}</div>}
    <div className="operations-feed"><div className="section-heading"><span>最近数据变化</span><small>DATABASE FEED</small></div>{operations.slice(0, 7).map((op, i) => <div className="operation-row" key={`${op.at}-${i}`}><span>{op.kind === "maintenance" ? <Wrench size={13} /> : <Activity size={13} />}</span><div><strong>{op.target} · {op.action}</strong><small>{op.actor} · {formatTime(op.at)}</small></div></div>)}</div>
  </aside>;
}
