import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { CreditRecord, UserCredit } from "@contracts/library";
import { api } from "../lib/api";

const stamp = (value: string) => new Date(value).toLocaleString("zh-CN", {
  timeZone: "Asia/Shanghai", hour12: false, dateStyle: "short", timeStyle: "medium",
});
const label = { normal: "正常", warning: "爽约提醒", restricted: "暂停新预约" };

export function CreditNotice({ credit, compact = false }: { credit: UserCredit; compact?: boolean }) {
  if (compact && credit.creditStatus === "normal") return null;
  return <div className={"credit-note " + credit.creditStatus} role="status">
    <strong>{label[credit.creditStatus]} · 近 30 天爽约 {credit.violationCount} 次</strong>
    {credit.penaltyUntil && <div>新预约将于 {stamp(credit.penaltyUntil)}（北京时间）恢复。已有预约仍可使用。</div>}
    {!credit.penaltyUntil && credit.creditStatus === "warning" && <div>当前可预约，请按时签到或提前取消。</div>}
    {!compact && <div>每次爽约时回看 30 天，累计 2 次提醒，达到 3 次或以上从该次起暂停新预约 7 天。系统故障导致的爽约可联系馆员撤销。</div>}
  </div>;
}

type Page = { records: CreditRecord[]; hasMore: boolean };
export function CreditManager({ onChanged }: { onChanged: () => Promise<void> }) {
  const [status, setStatus] = useState<CreditRecord["status"]>("expired");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<CreditRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const before = history.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ status, search });
    if (before) params.set("before", String(before));
    setPage(null); setError("");
    api<Page>("/admin/reservations?" + params, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [status, search, before, revision]);

  const action = (s: string) => s === "expired" ? "撤销违约" : "删除记录";
  async function remove() {
    if (!target || busy) return;
    setBusy(true);
    try {
      await api("/admin/reservations/" + target.id, { method: "DELETE" });
      dialog.current?.close();
      toast.success(target.status === "expired" ? "已撤销违约，信用已重新计算" : "已删除取消记录");
      if (page?.records.length === 1) setHistory(h => h.slice(0, -1));
      void onChanged().catch(() => toast.error("统计刷新失败，请刷新页面"));
    } catch (e) {
      dialog.current?.close();
      toast.error(e instanceof Error ? e.message : "操作失败");
    } finally { setBusy(false); setRevision(v => v + 1); }
  }
  return <section className="credit-manager">
    <h2>预约信用管理</h2>
    <form onSubmit={e => { e.preventDefault(); setSearch(text.trim()); setHistory([]); setRevision(v => v + 1); }}>
      <select aria-label="记录状态" value={status} onChange={e => { setStatus(e.target.value as CreditRecord["status"]); setHistory([]); }}>
        <option value="expired">已过期</option><option value="cancelled">已取消</option>
      </select>
      <input aria-label="查询预约" maxLength={100} placeholder="账号、姓名或预约编号" value={text} onChange={e => setText(e.target.value)} />
      <button>查询</button>
      <button type="button" onClick={() => { setText(""); setSearch(""); setHistory([]); setRevision(v => v + 1); }}>重置</button>
    </form>
    <small>仅显示实际用户的预约，时间为北京时间。撤销违约会永久删除对应的过期记录。</small>
    {error ? <p role="alert">{error}</p> : !page ? <p>查询中…</p> : !page.records.length ? <p>没有符合条件的记录</p> :
      page.records.map(r => <div key={r.id} className="credit-row">
        <div><strong>{r.displayName} · {r.account}</strong><small>#{r.id} · {r.seatCode} · {stamp(r.startsAt)}</small></div>
        <div>{label[r.creditStatus]}<small>近 30 天爽约 {r.violationCount} 次{r.penaltyUntil && " · 限制至 " + stamp(r.penaltyUntil)}</small></div>
        <button onClick={() => { setTarget(r); dialog.current?.showModal(); }}>{action(r.status)}</button>
      </div>)}
    {(before || page?.hasMore) && <footer>
      <button disabled={!before} onClick={() => setHistory(h => h.slice(0,-1))}>上一页</button>
      <span>第 {history.length + 1} 页</span>
      <button disabled={!page?.hasMore} onClick={() => page && setHistory(h => [...h, page.records[page.records.length - 1].id])}>下一页</button>
    </footer>}
    <dialog ref={dialog} aria-labelledby="credit-question" onCancel={e => { if (busy) e.preventDefault(); }}>
      {target && <><h2 id="credit-question">确认{action(target.status)}？</h2>
        <p>{target.displayName}（{target.account}） · 预约 #{target.id}<br/>{target.seatCode} · {stamp(target.startsAt)}</p>
        <p>该预约将从历史记录和统计中永久删除，无法恢复。{target.status === "expired" && "系统会重新计算该用户的爽约次数和限制期限。若仍满足处罚条件，限制将继续生效。"}</p>
        <footer><button disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
          <button disabled={busy} onClick={() => void remove()}>确认{action(target.status)}</button></footer></>}
    </dialog>
  </section>;
}
