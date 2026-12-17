import { sql } from "../statements";
import dijkstra from "dijkstrajs";
import type { DbAdapter } from "../db";
import type { NavigationRoute, NavNode, RoutePreference, RouteSegment, RouteTransition } from "../../contracts/library";

type NodeRow = { node_id: number; floor_id: number; name: string; kind: NavNode["kind"]; x: number; y: number; accessible: boolean };
type EdgeRow = { from_node_id: number; to_node_id: number; length_m: number; accessible: boolean };
type ConnectorKind = "elevator" | "stairs";
type RouteCore = Omit<NavigationRoute, "targetSeatId" | "targetFloorId">;
/** 末段落点：走廊节点 → 座位可达点 → 座位本身，均不穿越桌组与天井。 */
type SeatApproach = {
  node_id: number; seat_code: string;
  seat_x: number; seat_y: number; approach_x: number; approach_y: number;
  distance: number;
};

const WALK_SPEED_M_S = 1.15;

async function graphFor(db: DbAdapter, floorId: number, accessible: boolean) {
  const [nodes, edges] = await Promise.all([
    db.query<NodeRow>(sql.nodes, [floorId]),
    db.query<EdgeRow>(sql.edges, [floorId]),
  ]);
  const graph: Record<string, Record<string, number>> = {};
  for (const node of nodes.rows) graph[String(node.node_id)] = {};
  for (const edge of edges.rows) {
    if (accessible && !edge.accessible) continue;
    graph[String(edge.from_node_id)][String(edge.to_node_id)] = Number(edge.length_m);
    graph[String(edge.to_node_id)][String(edge.from_node_id)] = Number(edge.length_m);
  }
  return { nodes: nodes.rows, graph };
}

/**
 * 为目标座位挑选末段：先由 seat_approach_point() 求椅背后的可达点，
 * 再用 nav_segment_clear() 只保留「不穿桌组、不穿天井」的走廊节点，取最近的一个。
 */
async function seatApproach(db: DbAdapter, seatId: number, floorId: number, accessible: boolean): Promise<SeatApproach> {
  const result = await db.query<SeatApproach>(
    sql.approach,
    [seatId, floorId, accessible],
  );
  if (!result.rows[0]) throw new Error("目标座位附近没有不穿家具的导航节点");
  return result.rows[0];
}

async function segmentToNode(
  db: DbAdapter, floorId: number, originNodeId: number, targetNodeId: number,
  accessible: boolean, instruction: string, approach?: SeatApproach,
): Promise<RouteSegment> {
  const { nodes, graph } = await graphFor(db, floorId, accessible);
  let ids: string[];
  try {
    ids = dijkstra.find_path(graph, String(originNodeId), String(targetNodeId));
  } catch {
    throw new Error(accessible
      ? "当前起点与目标之间没有无障碍路径，请更换起点或关闭“仅使用无障碍通道”"
      : "当前起点与目标之间没有可达路径");
  }
  if (!ids.length) throw new Error(accessible ? "当前无障碍条件下没有可达路径" : "当前起点与目标之间没有可达路径");
  const byId = new Map(nodes.map((n) => [String(n.node_id), n]));
  const points = ids.map((id) => { const n = byId.get(id)!; return { x: Number(n.x), y: Number(n.y) }; });
  let distanceM = 0;
  for (let i = 1; i < points.length; i++) {
    distanceM += Math.hypot(points[i - 1].x - points[i].x, points[i - 1].y - points[i].y);
  }
  if (approach) {
    points.push({ x: Number(approach.approach_x), y: Number(approach.approach_y) });
    points.push({ x: Number(approach.seat_x), y: Number(approach.seat_y) });
    distanceM += Number(approach.distance);
  }
  const floor = await db.query<{ name: string }>(sql.floorName, [floorId]);
  return { floorId, floorName: floor.rows[0].name, points, distanceM, instruction };
}

async function connectorNode(db: DbAdapter, floorId: number, kind: ConnectorKind) {
  const result = await db.query<NodeRow>(
    sql.connector,
    [floorId, kind],
  );
  if (!result.rows[0]) throw new Error(`${floorId} 层缺少${kind === "elevator" ? "电梯" : "楼梯"}导航节点`);
  return result.rows[0];
}

async function buildCrossFloorCandidate(
  db: DbAdapter, origin: NodeRow, target: { floor_id: number; floor_name: string; seat_code: string },
  seatId: number, accessible: boolean, kind: ConnectorKind,
): Promise<RouteCore> {
  const targetFloorId = Number(target.floor_id);
  const [fromConnector, toConnector, approach] = await Promise.all([
    connectorNode(db, Number(origin.floor_id), kind),
    connectorNode(db, targetFloorId, kind),
    seatApproach(db, seatId, targetFloorId, accessible),
  ]);
  const connectorName = kind === "elevator" ? "电梯厅" : "楼梯间";
  const first = await segmentToNode(db, Number(origin.floor_id), Number(origin.node_id), Number(fromConnector.node_id), accessible, `沿引导线前往${connectorName}`);
  const second = await segmentToNode(db, targetFloorId, Number(toConnector.node_id), Number(approach.node_id), accessible, `沿主通道前往 ${approach.seat_code}`, approach);
  const floorResult = await db.query<{ floor_id: number; name: string; level_no: number; height_m: number }>(
    sql.levels,
  );
  const fromFloor = floorResult.rows.find((floor) => Number(floor.floor_id) === Number(origin.floor_id))!;
  const toFloor = floorResult.rows.find((floor) => Number(floor.floor_id) === targetFloorId)!;
  const fromLevel = Number(fromFloor.level_no);
  const toLevel = Number(toFloor.level_no);
  const levelDelta = Math.abs(toLevel - fromLevel);
  // 竖向爬升按实际跨越的各层高度累加（1F 4.20m + 2F 3.60m），而不是「起点层高 × 层差」。
  const verticalDistanceM = floorResult.rows
    .filter((floor) => {
      const level = Number(floor.level_no);
      return level >= Math.min(fromLevel, toLevel) && level < Math.max(fromLevel, toLevel);
    })
    .reduce((sum, floor) => sum + Number(floor.height_m || 3.6), 0);
  // 电梯计入候梯与启停时间；楼梯按竖向爬升速度估算，供自动模式公平比较。
  const verticalSeconds = kind === "elevator" ? 45 + Math.max(0, levelDelta - 1) * 12 : Math.ceil(verticalDistanceM / 0.55);
  const transition: RouteTransition = {
    kind, fromFloorId: Number(origin.floor_id), toFloorId: targetFloorId,
    fromFloorName: fromFloor.name, toFloorName: toFloor.name,
    from: { x: Number(fromConnector.x), y: Number(fromConnector.y) },
    to: { x: Number(toConnector.x), y: Number(toConnector.y) },
    verticalDistanceM, estimatedSeconds: verticalSeconds,
    instruction: kind === "elevator" ? `乘电梯前往${toFloor.name}` : `经楼梯前往${toFloor.name}`,
  };
  const horizontalDistance = first.distanceM + second.distanceM;
  return {
    segments: [first, second], transition,
    totalDistanceM: horizontalDistance + verticalDistanceM,
    estimatedSeconds: Math.round(horizontalDistance / WALK_SPEED_M_S + verticalSeconds),
    steps: [
      `从${origin.name}前往本层${connectorName}`,
      transition.instruction,
      `${kind === "elevator" ? "出电梯" : "离开楼梯间"}后沿主通道前往 ${target.seat_code}`,
      "到达座位后请按时签到",
    ],
  };
}

export async function findNavigationRoute(
  db: DbAdapter, originNodeId: number, seatId: number, accessible: boolean, preference: RoutePreference = "auto",
): Promise<NavigationRoute> {
  const originResult = await db.query<NodeRow>(
    sql.origin, [originNodeId],
  );
  const origin = originResult.rows[0];
  if (!origin) throw new Error("当前位置节点不存在");
  if (accessible && !origin.accessible) {
    throw new Error(`${origin.name}不属于无障碍起点，请改选主入口、电梯厅或服务台，或关闭“仅使用无障碍通道”`);
  }
  const targetResult = await db.query<{ floor_id: number; floor_name: string; seat_code: string }>(
    sql.target, [seatId],
  );
  const target = targetResult.rows[0];
  if (!target) throw new Error("目标座位不存在");
  const targetFloorId = Number(target.floor_id);
  if (Number(origin.floor_id) === targetFloorId) {
    const approach = await seatApproach(db, seatId, targetFloorId, accessible);
    const segment = await segmentToNode(db, targetFloorId, originNodeId, Number(approach.node_id), accessible, `沿主通道前往 ${approach.seat_code}`, approach);
    return {
      segments: [segment], transition: null, totalDistanceM: segment.distanceM,
      estimatedSeconds: Math.round(segment.distanceM / WALK_SPEED_M_S),
      steps: [`从${origin.name}出发`, `沿主通道步行至 ${target.seat_code}`, "到达座位后请按时签到"],
      targetSeatId: seatId, targetFloorId,
    };
  }

  const kinds: ConnectorKind[] = accessible ? ["elevator"] : preference === "auto" ? ["elevator", "stairs"] : [preference];
  const candidates: RouteCore[] = [];
  let lastError: unknown;
  for (const kind of kinds) {
    try { candidates.push(await buildCrossFloorCandidate(db, origin, target, seatId, accessible, kind)); }
    catch (error) { lastError = error; if (preference !== "auto") throw error; }
  }
  if (!candidates.length) throw lastError instanceof Error ? lastError : new Error("没有可用的跨楼层路线");
  candidates.sort((a, b) => a.estimatedSeconds - b.estimatedSeconds || a.totalDistanceM - b.totalDistanceM);
  return { ...candidates[0], targetSeatId: seatId, targetFloorId };
}
