import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, BookOpen, CalendarDays, ChevronDown, Layers3, Map, MapPin, Maximize2, RefreshCw, RotateCcw, Scan, UserRound, ZoomIn, ZoomOut } from "lucide-react";
import { Toaster, toast } from "sonner";
import type { BootstrapData, NavNode, NavigationRoute, Reservation, Seat, SeatRecommendation, SimulationEvent, ZoneAvailability } from "@contracts/library";
import { api, getToken, login, patch, post } from "../lib/api";
import { defaultBookingRange, rangeFromInputs } from "../lib/time";
import LibraryScene, { type SceneHandle } from "../components/LibraryScene";
import { FilterPanel, type SeatFilters } from "../components/FilterPanel";
import { SeatPanel } from "../components/SeatPanel";
import { BookingsView, BookingPolicy } from "../components/BookingsView";
import { NavigationControls, NavigationDetails } from "../components/NavigationPanels";
import { AdminDashboard, AdminSidebar, type MaintenanceOrder, type NewSeatInput } from "../components/AdminDashboard";
import { SimulationPanel, type OperationItem } from "../components/SimulationPanel";

type View = "map" | "bookings" | "navigation" | "admin";
const emptyFilters: SeatFilters = { zoneId: 0, power: false, window: false, lamp: false, accessible: false, quiet: false };

export default function Home() {
  const [data, setData] = useState<BootstrapData | null>(null);
  const [bootError, setBootError] = useState("");
  const [view, setView] = useState<View>("map");
  const [userMenu, setUserMenu] = useState(false);
  const initial = useMemo(defaultBookingRange, []);
  const [date, setDate] = useState(initial.date); const [start, setStart] = useState(initial.start); const [duration, setDuration] = useState(initial.duration);
  const [filters, setFilters] = useState<SeatFilters>(emptyFilters);
  const [floorId, setFloorId] = useState(2);
  const [seats, setSeats] = useState<Seat[]>([]); const [sceneLoading, setSceneLoading] = useState(false);
  const [availability, setAvailability] = useState<ZoneAvailability[]>([]);
  const [recommendations, setRecommendations] = useState<SeatRecommendation[]>([]); const [recommendLoading, setRecommendLoading] = useState(false);
  const [selectedSeatId, setSelectedSeatId] = useState<number | null>(35);
  const [busy, setBusy] = useState(false); const [busyId, setBusyId] = useState<number | null>(null);
  const [originFloorId, setOriginFloorId] = useState(2); const [nodes, setNodes] = useState<NavNode[]>([]); const [originNodeId, setOriginNodeId] = useState<number | null>(null);
  const [targetSeatId, setTargetSeatId] = useState<number | null>(null); const [accessibleRoute, setAccessibleRoute] = useState(true);
  const [routePreference, setRoutePreference] = useState<"auto" | "elevator" | "stairs">("auto");
  const [route, setRoute] = useState<NavigationRoute | null>(null); const [segmentIndex, setSegmentIndex] = useState(0); const [navLoading, setNavLoading] = useState(false); const [navigating, setNavigating] = useState(false); const [navFinished, setNavFinished] = useState(false);
  const [orders, setOrders] = useState<MaintenanceOrder[]>([]); const [operations, setOperations] = useState<OperationItem[]>([]);
  const [seed, setSeed] = useState(20261123); const [simulationCount, setSimulationCount] = useState(12); const [simulationBusy, setSimulationBusy] = useState(false);
  const [liveSimulation, setLiveSimulation] = useState(false); const [events, setEvents] = useState<SimulationEvent[]>([]);
  const sceneRef = useRef<SceneHandle>(null);
  const range = useMemo(() => rangeFromInputs(date, start, duration), [date, start, duration]);

  const refresh = useCallback(async () => {
    const next = await api<BootstrapData>("/library/bootstrap"); setData(next); return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        if (!getToken()) await login("reader", "demo123");
        await refresh();
      } catch {
        try { await login("reader", "demo123"); await refresh(); }
        catch (error) { if (!cancelled) setBootError(error instanceof Error ? error.message : "系统初始化失败"); }
      }
    }
    void boot(); return () => { cancelled = true; };
  }, [refresh]);

  useEffect(() => {
    if (!data || (view !== "bookings" && view !== "map")) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh().catch(() => {});
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [view, data, refresh]);

  useEffect(() => { setRecommendations([]); }, [range, filters, data?.user.userId]);

  const loadSeats = useCallback(async () => {
    if (!data) return;
    setSceneLoading(true);
    try {
      // 三层共享同一时段与设施筛选；区域筛选只作用于当前操作层。
      // 同时拉取全馆区域余量（get_zone_availability），供区域卡片与下拉展示。
      const [results, availabilityResult] = await Promise.all([
        Promise.all(data.floors.map(async (floor) => {
          const query = new URLSearchParams({ floorId: String(floor.floorId), start: range.start, end: range.end, zoneId: String(floor.floorId === floorId ? filters.zoneId : 0), power: filters.power ? "1" : "0", window: filters.window ? "1" : "0", lamp: filters.lamp ? "1" : "0", accessible: filters.accessible ? "1" : "0" });
          const result = await api<{ seats: Seat[] }>(`/library/seats?${query}`);
          return result.seats;
        })),
        api<{ availability: ZoneAvailability[] }>(`/library/zones/availability?${new URLSearchParams({ start: range.start, end: range.end })}`),
      ]);
      const allSeats = results.flat(); setSeats(allSeats); setAvailability(availabilityResult.availability);
      const unavailable = new Set(allSeats.filter(s => s.displayStatus !== "available").map(s => s.seatId));
      setRecommendations(items => items.filter(item => !unavailable.has(item.seatId)));
      const activeZones = new Set(data.floors.find((floor) => floor.floorId === floorId)?.zones.map((zone) => zone.zoneId));
      const activeSeats = allSeats.filter((seat) => activeZones.has(seat.zoneId));
      if (view === "map" && activeSeats.length && !activeSeats.some((s) => s.seatId === selectedSeatId)) setSelectedSeatId(activeSeats[0].seatId);
    } catch (error) { toast.error(error instanceof Error ? error.message : "座位加载失败"); }
    finally { setSceneLoading(false); }
  }, [data, floorId, range.start, range.end, filters, view, selectedSeatId]);

  useEffect(() => { void loadSeats(); }, [loadSeats]);

  const loadAdmin = useCallback(async () => {
    try {
      const [orderResult, operationResult] = await Promise.all([
        api<{ orders: MaintenanceOrder[] }>("/admin/maintenance"), api<{ operations: OperationItem[] }>("/library/operations"),
      ]);
      setOrders(orderResult.orders); setOperations(operationResult.operations);
    } catch (error) { toast.error(error instanceof Error ? error.message : "运营数据加载失败"); }
  }, []);

  useEffect(() => { if (view === "admin") void loadAdmin(); }, [view, loadAdmin]);

  const computeRoute = useCallback(async () => {
    if (!originNodeId || !targetSeatId) return;
    const origin = nodes.find((node) => node.nodeId === originNodeId);
    if (accessibleRoute && origin && !origin.accessible) {
      setRoute(null);
      return;
    }
    setNavLoading(true);
    try {
      const result = await api<{ route: NavigationRoute }>(`/navigation/route?originNodeId=${originNodeId}&seatId=${targetSeatId}&accessible=${accessibleRoute ? "1" : "0"}&preference=${routePreference}`);
      // 生成路线后直接展示目的地所在楼层与末段，避免跳回起点楼层导致「点三楼却高亮别的楼层」。
      setRoute(result.route); setSegmentIndex(result.route.segments.length - 1); setNavigating(false); setNavFinished(false);
      setFloorId(result.route.targetFloorId);
    } catch (error) { setRoute(null); toast.error(error instanceof Error ? error.message : "路线计算失败"); }
    finally { setNavLoading(false); }
  }, [originNodeId, targetSeatId, accessibleRoute, routePreference, nodes]);

  useEffect(() => {
    if (view !== "navigation") return;
    setOriginNodeId(null); setRoute(null);
    void api<{ nodes: NavNode[] }>(`/navigation/nodes?floorId=${originFloorId}`).then((result) => {
      setNodes(result.nodes);
      const entrance = result.nodes.find((n) => n.kind === "entrance") || result.nodes.find((n) => n.kind !== "corridor");
      if (entrance) setOriginNodeId(entrance.nodeId);
    }).catch((error) => toast.error(error instanceof Error ? error.message : "位置节点加载失败"));
  }, [view, originFloorId]);

  useEffect(() => { if (view === "navigation") void computeRoute(); }, [view, computeRoute]);

  const selectRouteSegment = (index: number) => {
    if (!route?.segments[index]) return;
    setSegmentIndex(index); setFloorId(route.segments[index].floorId);
    setNavigating(false); setNavFinished(false);
  };

  const completeRouteSegment = () => {
    if (!route) return;
    const next = segmentIndex + 1;
    if (next < route.segments.length) {
      setSegmentIndex(next); setFloorId(route.segments[next].floorId); setNavFinished(false);
    } else {
      setNavigating(false); setNavFinished(true);
      toast.success("已到达预约座位", { description: "导航播放完成，到达后请按时签到。" });
    }
  };

  const toggleRoutePlayback = () => {
    if (!route) return;
    if (navigating) { setNavigating(false); return; }
    // 连续引导始终从起点楼层开始播放，逐段推进并自动跨层。
    setSegmentIndex(0); setFloorId(route.segments[0].floorId); setNavFinished(false); setNavigating(true);
  };

  const switchRole = async (role: "reader" | "admin") => {
    setUserMenu(false); setData(null); setBootError(""); setLiveSimulation(false);
    try {
      await login(role === "admin" ? "admin" : "reader", role === "admin" ? "admin123" : "demo123");
      await refresh(); setView(role === "admin" ? "admin" : "map");
      toast.success(`已切换为${role === "admin" ? "馆员" : "读者"}演示身份`);
    } catch (error) { setBootError(error instanceof Error ? error.message : "身份切换失败"); }
  };

  const changeView = (next: View) => {
    if (next === "navigation") {
      const active = data?.reservations.find((r) => ["reserved", "checked_in"].includes(r.status));
      setTargetSeatId((current) => current || active?.seatId || selectedSeatId);
      setOriginFloorId(floorId); setView(next);
    } else { setNavigating(false); setLiveSimulation(false); setView(next); }
  };

  const openNavigation = (seatId: number) => {
    setSelectedSeatId(seatId); setTargetSeatId(seatId); setOriginFloorId(floorId); setView("navigation");
  };

  const selectSceneSeat = (seatId: number) => {
    const seat = seats.find((item) => item.seatId === seatId);
    const targetFloor = data?.floors.find((floor) => floor.zones.some((zone) => zone.zoneId === seat?.zoneId));
    if (targetFloor && targetFloor.floorId !== floorId) setFloorId(targetFloor.floorId);
    setSelectedSeatId(seatId);
    if (view === "navigation") setTargetSeatId(seatId);
  };

  const reserve = async () => {
    if (!selectedSeatId) return;
    setBusy(true);
    try {
      const result = await post<{ reservation: Reservation }>("/reservations", { seatId: selectedSeatId, start: range.start, end: range.end });
      toast.success(`已预约 ${result.reservation.seatCode}`, { description: "预约已写入数据库，可在“我的预约”中签到或导航。" });
      await refresh(); await loadSeats();
    } catch (error) { void refresh().catch(() => {}); toast.error("预约未完成", { description: error instanceof Error ? error.message : "请稍后重试" }); }
    finally { setBusy(false); }
  };

  const reservationAction = async (id: number, action: "cancel" | "check-in" | "check-out") => {
    setBusyId(id);
    try {
      await post(`/reservations/${id}/${action}`);
      toast.success(action === "cancel" ? "预约已取消，时段已释放" : action === "check-in" ? "签到成功，开始使用座位" : "签退成功，感谢保持座位整洁");
      await refresh(); await loadSeats();
    } catch (error) { toast.error(error instanceof Error ? error.message : "操作失败"); }
    finally { setBusyId(null); }
  };

  const report = async (title: string, description: string) => {
    if (!selectedSeatId) return;
    setBusy(true);
    try { await post("/maintenance", { seatId: selectedSeatId, title, description, priority: "medium" }); toast.success("维护工单已提交", { description: "该座位已暂时标记为维护中。" }); await refresh(); await loadSeats(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "工单提交失败"); throw error; }
    finally { setBusy(false); }
  };

  const updateSeatStatus = async (seatId: number, status: string) => {
    try { await patch(`/admin/seats/${seatId}`, { status }); toast.success("座位状态已更新"); await loadSeats(); await refresh(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "状态更新失败"); }
  };

  const updateZone = async (id: number, maxBookingMinutes: number, isQuiet: boolean) => {
    try { await patch(`/admin/zones/${id}`, { maxBookingMinutes, isQuiet }); toast.success("区域预约规则已更新"); await refresh(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "区域规则更新失败"); }
  };

  const updateFloor = async (id: number, openTime: string | null, closeTime: string | null) => {
    try {
      await patch(`/admin/floors/${id}`, { openTime, closeTime });
      toast.success("楼层开放时间已更新", { description: openTime ? `本层按 ${openTime}–${closeTime} 覆盖馆级时间。` : "已恢复继承馆级开放时间。" });
      await refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "楼层时间更新失败"); }
  };

  const recommend = async () => {
    setRecommendLoading(true);
    try {
      const query = new URLSearchParams({ start: range.start, end: range.end, power: filters.power ? "1" : "0", window: filters.window ? "1" : "0", lamp: filters.lamp ? "1" : "0", accessible: filters.accessible ? "1" : "0", quiet: filters.quiet ? "1" : "0" });
      const result = await api<{ recommendations: SeatRecommendation[] }>(`/library/recommend?${query}`);
      setRecommendations(result.recommendations);
      if (!result.recommendations.length) toast.info("当前时段没有可推荐的空座", { description: "可调整时段或放宽无障碍偏好。" });
    } catch (error) { toast.error(error instanceof Error ? error.message : "推荐计算失败"); }
    finally { setRecommendLoading(false); }
  };

  const pickRecommendation = (item: SeatRecommendation) => {
    // 推荐结果可能不满足全部硬过滤；定位时清除设施过滤，确保座位在场景中可见可选。
    setFilters({ ...emptyFilters, quiet: filters.quiet });
    setFloorId(item.floorId); setSelectedSeatId(item.seatId);
    toast.success(`已定位 ${item.seatCode}`, { description: `${item.floorName} · ${item.zoneName}；匹配 ${item.matchedPreferences} 项偏好，区域余量 ${item.zoneFree}/${item.zoneTotal}。` });
  };

  const addSeat = async (input: NewSeatInput) => {
    try { await post("/admin/seats", input); toast.success(`座位 ${input.seatCode} 已写入`, { description: "位置以 PostGIS 局部米制坐标保存。" }); await refresh(); await loadSeats(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "新增座位失败"); }
  };

  const updateOrder = async (id: number, status: string) => {
    try { await patch(`/admin/maintenance/${id}`, { status }); toast.success("工单状态已更新，座位状态已联动"); await loadAdmin(); await refresh(); await loadSeats(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "工单更新失败"); }
  };

  const runBatch = async () => {
    setSimulationBusy(true);
    try {
      const result = await post<{ events: SimulationEvent[] }>("/admin/simulation", { count: simulationCount, seed });
      setEvents(result.events); await Promise.all([refresh(), loadAdmin()]); await loadSeats();
      toast.success(`已执行 ${result.events.length} 次模拟操作`, { description: "所有状态变化均通过数据库业务函数完成。" });
    } catch (error) { toast.error(error instanceof Error ? error.message : "模拟失败"); }
    finally { setSimulationBusy(false); }
  };

  useEffect(() => {
    if (!liveSimulation || data?.user.role !== "admin") return;
    let stopped = false; let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped) return;
      try {
        const result = await post<{ events: SimulationEvent[] }>("/admin/simulation", { count: 1, seed: seed + Date.now() % 100000 });
        if (stopped) return;
        setEvents((current) => [...current.slice(-19), ...result.events]);
        await Promise.all([refresh(), loadAdmin()]);
        const delay = Math.max(800, Math.min(5000, (result.events[0]?.delayMinutes || 1) * 1000));
        timer = setTimeout(tick, delay);
      } catch (error) { toast.error(error instanceof Error ? error.message : "持续模拟已停止"); setLiveSimulation(false); }
    };
    void tick(); return () => { stopped = true; clearTimeout(timer); };
  }, [liveSimulation, data?.user.role, seed, refresh, loadAdmin]);

  if (!data) return <main className="boot-screen"><div className="boot-mark"><BookOpen size={34} /></div><h1>图书馆座位预约系统</h1><p>{bootError || "正在初始化 PostgreSQL、PostGIS 与楼层空间数据…"}</p>{bootError && <button className="primary-button" onClick={() => void switchRole("reader")}><RefreshCw size={16} />重新连接</button>}<span>LIBRARY SEAT RESERVATION · 2026</span></main>;

  const activeFloor = data.floors.find((f) => f.floorId === floorId);
  const activeZoneIds = new Set(activeFloor?.zones.map((zone) => zone.zoneId));
  const activeSeats = seats.filter((seat) => activeZoneIds.has(seat.zoneId));
  const selectedSeat = seats.find((s) => s.seatId === selectedSeatId) || null;
  const available = activeSeats.filter((s) => s.displayStatus === "available").length;
  const floorName = activeFloor?.name || "楼层";
  const navItems = [
    { id: "map" as View, label: "选座地图", icon: Map }, { id: "bookings" as View, label: "我的预约", icon: CalendarDays },
    { id: "navigation" as View, label: "馆内导航", icon: MapPin }, ...(data.user.role === "admin" ? [{ id: "admin" as View, label: "运营管理", icon: BarChart3 }] : []),
  ];

  return <div className="app-shell">
    <Toaster position="top-center" richColors closeButton />
    <header className="app-header">
      <button className="brand" onClick={() => changeView("map")} aria-label="返回选座地图"><span className="brand-symbol"><Layers3 size={22} /></span><span><strong>图书馆座位预约系统</strong><small>LIBRARY SEAT RESERVATION</small></span></button>
      <nav className="main-nav" aria-label="主导航">{navItems.map((item) => <button key={item.id} className={view === item.id ? "active" : ""} onClick={() => changeView(item.id)}><item.icon size={16} />{item.label}{item.id === "bookings" && data.reservations.some((r) => ["reserved", "checked_in"].includes(r.status)) && <i />}</button>)}</nav>
      <div className="header-actions"><div className="header-stat"><span title="从现在起可连续预约 30 分钟的座位">当前可用</span><strong>{data.stats.availableNow}<small> / {data.stats.totalSeats}</small></strong></div>
        <div className="user-menu-wrap"><button className="user-button" aria-expanded={userMenu} onClick={() => setUserMenu(!userMenu)}><UserRound size={17} /><span><strong>{data.user.displayName}</strong><small>{data.user.role === "admin" ? "馆员" : "读者"}</small></span><ChevronDown size={14} /></button>
          {userMenu && <div className="user-dropdown"><strong>{data.user.account}</strong><p>演示身份由服务端签名会话识别。</p><button onClick={() => void switchRole(data.user.role === "admin" ? "reader" : "admin")}>切换为{data.user.role === "admin" ? "读者" : "馆员"}演示</button><button onClick={() => { setUserMenu(false); void refresh().then(() => toast.success("数据已刷新")); }}>刷新当前数据</button></div>}
        </div>
      </div>
    </header>

    {view === "bookings" ? <div className="booking-content"><BookingsView credit={data.credit} reservations={data.reservations} busyId={busyId} onAction={(id, action) => void reservationAction(id, action)} onNavigate={openNavigation} onBrowse={() => changeView("map")} /><BookingPolicy /></div> :
      <main className={`workspace-grid view-${view}`}>
        {view === "map" && <FilterPanel floors={data.floors} floorId={floorId} onFloor={(id) => { setFloorId(id); setSelectedSeatId(null); }} date={date} start={start} duration={duration} onDate={setDate} onStart={setStart} onDuration={setDuration} filters={filters} onFilters={setFilters} seats={activeSeats} available={available} availability={availability} recommendations={recommendations} recommendLoading={recommendLoading} onRecommend={() => void recommend()} onPickRecommendation={pickRecommendation} />}
        {view === "navigation" && <NavigationControls floors={data.floors} originFloorId={originFloorId} onOriginFloor={(id) => { setOriginFloorId(id); setFloorId(id); }} nodes={nodes} originNodeId={originNodeId} onOrigin={setOriginNodeId} accessible={accessibleRoute} onAccessible={setAccessibleRoute} preference={routePreference} onPreference={setRoutePreference} reservations={data.reservations} selectedSeat={selectedSeat} targetSeatId={targetSeatId} onTarget={setTargetSeatId} onCompute={() => void computeRoute()} loading={navLoading} />}
        {view === "admin" && <AdminSidebar engine={data.database.engine} postgis={data.database.postgis} floors={data.floors} seatCount={data.stats.totalSeats} onZone={updateZone} onFloor={updateFloor} onAddSeat={addSeat} />}

        {(view === "map" || view === "navigation") && <section className="map-workspace">
          <div className="map-toolbar"><div><span className="seat-kicker">{view === "navigation" ? "3D WAYFINDING" : "LIVE 3-FLOOR SEAT MAP"}</span><h1>{view === "navigation" ? `导航 · ${floorName}` : <>{floorName}<span className="overview-title"> · 三层总览</span></>}</h1></div><div className="map-tools"><span className="render-label"><i />2.5D / WebGL</span><button className="icon-button" aria-label="放大" onClick={() => sceneRef.current?.zoomIn()}><ZoomIn size={17} /></button><button className="icon-button" aria-label="缩小" onClick={() => sceneRef.current?.zoomOut()}><ZoomOut size={17} /></button><button className="icon-button" aria-label="俯视视图" onClick={() => sceneRef.current?.topView()}><Scan size={17} /></button><button className="icon-button" aria-label="重置视角" onClick={() => sceneRef.current?.reset()}><RotateCcw size={17} /></button></div></div>
          <div className="scene-wrap"><LibraryScene ref={sceneRef} seats={seats} floors={data.floors} floorId={floorId} selectedSeatId={selectedSeatId} onSelect={selectSceneSeat} route={view === "navigation" ? route : null} segmentIndex={segmentIndex} navigating={navigating} onSegmentComplete={completeRouteSegment} /><div className="scene-stack-note"><Layers3 size={14} /><strong>三层同屏</strong><span>{activeFloor?.levelNo}F 实体 · 其余半透明</span></div>{sceneLoading && <div className="scene-loading"><RefreshCw size={15} className="spin" />正在同步三层座位</div>}<div className="scene-compass"><Maximize2 size={13} /><span>拖拽旋转 · 滚轮缩放 · 点击选座</span></div></div>
          <div className="map-statusbar"><span><i className="available" />{available} 个座位当前可预约</span><span>{range.from.toLocaleDateString("zh-CN")} · {start} / {duration} 分钟</span><span>三层同时段 · 坐标单位：米</span></div>
        </section>}
        {view === "admin" && <AdminDashboard onChanged={async () => { await Promise.all([refresh(), loadAdmin()]); }} stats={data.stats} orders={orders} onStatus={(id, status) => void updateOrder(id, status)} />}

        {view === "map" && <SeatPanel credit={data.credit} seat={selectedSeat} seats={activeSeats} onSelect={setSelectedSeatId} start={range.start} end={range.end} reservations={data.reservations} user={data.user} busy={busy} onReserve={() => void reserve()} onNavigate={openNavigation} onReport={report} onSeatStatus={updateSeatStatus} />}
        {view === "navigation" && <NavigationDetails route={route} segmentIndex={segmentIndex} onSegment={selectRouteSegment} navigating={navigating} finished={navFinished} onToggle={toggleRoutePlayback} />}
        {view === "admin" && <SimulationPanel seed={seed} onSeed={setSeed} count={simulationCount} onCount={setSimulationCount} busy={simulationBusy} onRun={() => void runBatch()} live={liveSimulation} onLive={setLiveSimulation} events={events} operations={operations} />}
      </main>}
  </div>;
}
