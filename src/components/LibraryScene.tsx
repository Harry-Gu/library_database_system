import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Floor, NavigationRoute, PlanPoint, Seat, Zone } from "@contracts/library";

export interface SceneHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  topView: () => void;
}

interface Props {
  seats: Seat[];
  floors: Floor[];
  floorId: number;
  selectedSeatId: number | null;
  onSelect: (seatId: number) => void;
  route?: NavigationRoute | null;
  segmentIndex?: number;
  navigating?: boolean;
  onSegmentComplete?: () => void;
}

interface SceneApi extends SceneHandle {
  updateSeats: (seats: Seat[], selected: number | null, activeFloorId: number) => void;
  updateRoute: (route: NavigationRoute | null | undefined, navigating: boolean, segmentIndex: number) => void;
}

const COLORS = {
  floor: 0xf3ede2, slab: 0xd8d0c2, edge: 0x8a8275, table: 0xa47a55, tableDark: 0x6f5a48,
  available: 0x4f7c6b, reserved: 0xd6a83c, occupied: 0xb96850,
  unbookable: 0xb5bac3, maintenance: 0x88847c, disabled: 0xaaa69e, selected: 0xf2e297,
  route: 0xe8c84d, ink: 0x262626, shelf: 0x7a6a58, metal: 0x4c4841,
};
const FLOOR_GAP = 4.35;
const GHOST_OPACITY = 0.18;
const TABLE_SEAT_OFFSET = 1.2;
const ROUTE_LIFT = 0.06;

// 建筑平面 26m × 16m，局部米制坐标与 db/sql/03_seed.sql 完全一致。
const PLAN = { width: 26, depth: 16 };
const worldX = (x: number) => x - PLAN.width / 2;
const worldZ = (y: number) => y - PLAN.depth / 2;

// 区域主题色：静音灰绿、阅览米黄、协作暖橙、数字青灰，与异构家具呼应。
const ZONE_RUG: Record<Zone["zoneType"], number> = {
  quiet: 0xdde4d8, general: 0xeee3c8, collaboration: 0xefdcc0, digital: 0xd6e0e3,
};
const ZONE_ACCENT: Record<Zone["zoneType"], number> = {
  quiet: 0x7f9279, general: 0xb89a62, collaboration: 0xc98a55, digital: 0x6f8f96,
};

/** 东侧核心筒：东北角电梯井、东南角折返楼梯，功能点坐标与 nav_node 一致。 */
const SERVICE_DESK: PlanPoint = { x: 24.4, y: 8.0 };
const ENTRANCE: PlanPoint = { x: 0.4, y: 8.0 };
const ELEVATOR = {
  node: { x: 24.8, y: 13.3 },
  shaft: { x0: 23.9, x1: 25.7, y0: 12.4, y1: 14.2 },
};
/** 折返楼梯：两跑各 10 级，北端上下梯口，南端为休息平台。 */
const STAIR = {
  node: { x: 24.8, y: 4.7 },
  flightA: { x0: 23.75, x1: 24.75 },
  flightB: { x0: 24.85, x1: 25.85 },
  yEntry: 4.4,
  yLanding: 2.0,
  yBack: 0.7,
  steps: 10,
};
/** 单级踏步高：每层两跑各 10 级，共 20 级爬完一个层高。 */
const STAIR_STEP_RISE = FLOOR_GAP / (STAIR.steps * 2);
/** 踏步顶面连线相对梯段起止点的抬升（半级），让路线折线正好落在踏步上而不是踏步下。 */
const STAIR_NOSING = STAIR_STEP_RISE / 2;
/** 2F/3F 楼板在核心筒处开洞，让电梯井与楼梯间真正贯通。 */
const CORE_HOLES: PlanPoint[][] = [
  [{ x: 23.7, y: 0.7 }, { x: 25.9, y: 0.7 }, { x: 25.9, y: 4.4 }, { x: 23.7, y: 4.4 }, { x: 23.7, y: 0.7 }],
  [{ x: 23.9, y: 12.4 }, { x: 25.7, y: 12.4 }, { x: 25.7, y: 14.2 }, { x: 23.9, y: 14.2 }, { x: 23.9, y: 12.4 }],
];

const roundedBox = (width: number, height: number, depth: number, radius: number) =>
  new RoundedBoxGeometry(width, height, depth, 3, radius);

/** 座位编号末尾两位按每桌 4 座编码；返回稳定的桌组键，筛选后也不会重新拼桌。 */
function tableKey(seat: Seat): string | null {
  const match = seat.seatCode.match(/(\d+)$/);
  if (!match) return null;
  return `${seat.zoneId}:${seat.seatCode.replace(/\d+$/, "")}:${Math.floor((Number(match[1]) - 1) / 4)}`;
}

/** 从桌组中识别标准十字四座布局；管理员新增的同编号零散座位不会破坏原有桌具。 */
function tableLayout(seats: Seat[]): { center: PlanPoint; seats: Seat[] } | null {
  if (seats.length < 4) return null;
  for (let a = 0; a < seats.length - 3; a++) for (let b = a + 1; b < seats.length - 2; b++) {
    for (let c = b + 1; c < seats.length - 1; c++) for (let d = c + 1; d < seats.length; d++) {
      const candidate = [seats[a], seats[b], seats[c], seats[d]];
      const center = {
        x: candidate.reduce((sum, seat) => sum + seat.x, 0) / 4,
        y: candidate.reduce((sum, seat) => sum + seat.y, 0) / 4,
      };
      const valid = candidate.every((seat) => {
        const dx = seat.x - center.x; const dy = seat.y - center.y;
        return (Math.abs(Math.abs(dx) - TABLE_SEAT_OFFSET) < 0.08 && Math.abs(dy) < 0.08)
          || (Math.abs(Math.abs(dy) - TABLE_SEAT_OFFSET) < 0.08 && Math.abs(dx) < 0.08);
      });
      if (valid) return { center, seats: candidate };
    }
  }
  return null;
}

/** 数据库平面坐标 → 场景 Shape（Shape 的 y 轴在 rotateX(-90°) 后对应场景 -z）。 */
function toShape(points: PlanPoint[]): THREE.Shape {
  return new THREE.Shape(points.map((p) => new THREE.Vector2(p.x - PLAN.width / 2, -(p.y - PLAN.depth / 2))));
}
function toPath(points: PlanPoint[]): THREE.Path {
  return new THREE.Path(points.map((p) => new THREE.Vector2(p.x - PLAN.width / 2, -(p.y - PLAN.depth / 2))));
}

/** 折线路径：按弧长参数化，供导航动画与方向箭头使用。 */
class PolylinePath {
  readonly points: THREE.Vector3[];
  readonly total: number;
  private readonly lengths: number[] = [];

  constructor(points: THREE.Vector3[]) {
    this.points = points;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const length = points[i].distanceTo(points[i - 1]);
      this.lengths.push(length); total += length;
    }
    this.total = total;
  }

  at(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    if (!this.points.length) return target;
    if (this.total <= 1e-6) return target.copy(this.points[0]);
    const wanted = Math.max(0, Math.min(1, t)) * this.total;
    let acc = 0;
    for (let i = 0; i < this.lengths.length; i++) {
      const length = this.lengths[i];
      if (wanted <= acc + length || i === this.lengths.length - 1) {
        const local = length > 1e-6 ? Math.min(1, Math.max(0, (wanted - acc) / length)) : 0;
        return target.copy(this.points[i]).lerp(this.points[i + 1], local);
      }
      acc += length;
    }
    return target.copy(this.points[this.points.length - 1]);
  }
}

/** 折线带状网格：逐段铺四边形并在每个拐点补圆盘，转角不会被切掉也不会外凸。 */
function ribbonGeometry(points: THREE.Vector3[], width: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const half = width / 2;
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]; const b = points[i + 1];
    const dx = b.x - a.x; const dz = b.z - a.z; const length = Math.hypot(dx, dz);
    if (length < 1e-4) continue;
    const nx = (-dz / length) * half; const nz = (dx / length) * half;
    const a1 = new THREE.Vector3(a.x + nx, a.y, a.z + nz);
    const a2 = new THREE.Vector3(a.x - nx, a.y, a.z - nz);
    const b1 = new THREE.Vector3(b.x + nx, b.y, b.z + nz);
    const b2 = new THREE.Vector3(b.x - nx, b.y, b.z - nz);
    tri(a1, a2, b1); tri(a2, b2, b1);
  }
  const fan = 14;
  for (const p of points) {
    for (let k = 0; k < fan; k++) {
      const t0 = (k / fan) * Math.PI * 2; const t1 = ((k + 1) / fan) * Math.PI * 2;
      tri(p,
        new THREE.Vector3(p.x + Math.cos(t0) * half, p.y, p.z + Math.sin(t0) * half),
        new THREE.Vector3(p.x + Math.cos(t1) * half, p.y, p.z + Math.sin(t1) * half));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** 平躺在 XZ 平面、指向 +Z 的箭头片。 */
function arrowGeometry(size: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([
    0, 0, size * 0.6, -size * 0.52, 0, -size * 0.34, 0, 0, -size * 0.1,
    0, 0, size * 0.6, 0, 0, -size * 0.1, size * 0.52, 0, -size * 0.34,
  ], 3));
  return geometry;
}

/** 沿平面线段生成一段低矮玻璃护栏：细顶杆 + 底部夹槽，避免遮挡天井视线。 */
function glassRail(a: PlanPoint, b: PlanPoint, height: number, opacity: number): THREE.Group {
  const group = new THREE.Group();
  const dx = b.x - a.x; const dy = b.y - a.y; const length = Math.hypot(dx, dy);
  if (length < 0.01) return group;
  const rotationY = -Math.atan2(dy, dx);
  const center = new THREE.Vector3(worldX((a.x + b.x) / 2), 0, worldZ((a.y + b.y) / 2));
  const glass = new THREE.Mesh(new THREE.BoxGeometry(length, height, 0.035),
    new THREE.MeshStandardMaterial({ color: 0xcfe0dc, transparent: true, opacity, roughness: 0.1, depthWrite: false, side: THREE.DoubleSide }));
  glass.position.copy(center); glass.position.y = height / 2; glass.rotation.y = rotationY; group.add(glass);
  const metal = new THREE.MeshStandardMaterial({ color: 0x8f887d, roughness: 0.55, metalness: 0.25, transparent: opacity < 0.9, opacity: Math.min(1, opacity + 0.5) });
  const cap = new THREE.Mesh(new THREE.BoxGeometry(length, 0.045, 0.06), metal);
  cap.position.copy(center); cap.position.y = height + 0.02; cap.rotation.y = rotationY; group.add(cap);
  const shoe = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, 0.09), metal);
  shoe.position.copy(center); shoe.position.y = 0.03; shoe.rotation.y = rotationY; group.add(shoe);
  return group;
}

/** 开放式书架：局部 +Z 为取书正面，背板、侧板与层板明确区分朝向。 */
function bookshelf(group: THREE.Group, x: number, z: number, rotationY: number, palette: number[]) {
  const unit = new THREE.Group();
  unit.position.set(x, 0, z); unit.rotation.y = rotationY;
  const wood = new THREE.MeshStandardMaterial({ color: COLORS.shelf, roughness: 0.82 });
  const back = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 0.05), wood);
  back.position.set(0, 0.9, -0.185); back.castShadow = true; unit.add(back);
  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.8, 0.42), wood);
    panel.position.set(side * 1.17, 0.9, 0); panel.castShadow = true; unit.add(panel);
  }
  const shelfLevels = [0.05, 0.48, 0.91, 1.34, 1.77];
  for (const level of shelfLevels) {
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.05, 0.40), wood);
    board.position.set(0, level, 0); unit.add(board);
  }

  const rows = shelfLevels.slice(0, 4);
  const perRow = 9;
  const books = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.88 }), rows.length * perRow);
  const dummy = new THREE.Object3D();
  let index = 0;
  rows.forEach((level, row) => {
    for (let b = 0; b < perRow; b++) {
      const width = 0.15 + ((b + row) % 3) * 0.035;
      const height = 0.27 + ((b * 2 + row) % 4) * 0.022;
      dummy.position.set(-0.96 + b * 0.24, level + 0.025 + height / 2, 0.035);
      dummy.scale.set(width, height, 0.25); dummy.updateMatrix();
      books.setMatrixAt(index, dummy.matrix);
      books.setColorAt(index, new THREE.Color(palette[(b + row * 2) % palette.length]));
      index += 1;
    }
  });
  books.instanceMatrix.needsUpdate = true;
  if (books.instanceColor) books.instanceColor.needsUpdate = true;
  books.castShadow = true; unit.add(books);
  group.add(unit);
}

function plant(group: THREE.Group, x: number, z: number, scale = 1) {
  const unit = new THREE.Group();
  unit.position.set(x, 0, z); unit.scale.setScalar(scale);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.27, 0.44, 16),
    new THREE.MeshStandardMaterial({ color: 0xb3a590, roughness: 0.9 }));
  pot.position.y = 0.22; pot.castShadow = true; unit.add(pot);
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.02, 16),
    new THREE.MeshStandardMaterial({ color: 0x5b5146, roughness: 1 }));
  soil.position.y = 0.445; unit.add(soil);
  const leafMaterial = new THREE.MeshStandardMaterial({ color: 0x6f8f69, roughness: 0.92 });
  for (const [dx, dy, dz, radius] of [[0, 0.86, 0, 0.36], [-0.2, 0.70, 0.12, 0.27], [0.2, 0.74, -0.1, 0.29], [0.04, 1.12, 0.05, 0.25]]) {
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), leafMaterial);
    leaves.position.set(dx, dy, dz); leaves.castShadow = true; unit.add(leaves);
  }
  group.add(unit);
}

/** 核心筒细框架：四角立柱 + 顶部圈梁 + 东侧半高实墙与玻璃，只交代体量，不遮挡室内视线。 */
function coreFrame(group: THREE.Group, x0: number, x1: number, y0: number, y1: number, height: number) {
  const steel = new THREE.MeshStandardMaterial({ color: 0x8b8780, roughness: 0.5, metalness: 0.3 });
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, height, 0.07), steel);
    post.position.set(worldX(x), height / 2, worldZ(y)); group.add(post);
  }
  const beams: [number, number, number, number][] = [
    [(x0 + x1) / 2, y0, x1 - x0, 0.07], [(x0 + x1) / 2, y1, x1 - x0, 0.07],
    [x0, (y0 + y1) / 2, 0.07, y1 - y0], [x1, (y0 + y1) / 2, 0.07, y1 - y0],
  ];
  for (const [cx, cy, w, d] of beams) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, d), steel);
    beam.position.set(worldX(cx), height - 0.035, worldZ(cy)); group.add(beam);
  }
  // 东侧紧贴外墙：半高实墙交代“核心筒”，上方玻璃保证俯视时仍能看清梯段。
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, y1 - y0),
    new THREE.MeshStandardMaterial({ color: 0xd9d2c5, roughness: 0.85 }));
  wall.position.set(worldX(x1), 0.5, worldZ((y0 + y1) / 2)); wall.castShadow = true; group.add(wall);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.03, height - 1.05, y1 - y0),
    new THREE.MeshStandardMaterial({ color: 0xdfe9e6, transparent: true, opacity: 0.1, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide }));
  glass.position.set(worldX(x1), 1.05 + (height - 1.05) / 2, worldZ((y0 + y1) / 2)); group.add(glass);
}

/**
 * 折返楼梯：两跑各 10 级踏步、斜梁、扶手与休息平台，路线动画沿同一条折线爬升。
 * 踏步为开敞式，不设踢面，避免实心台阶在俯视时遮住一层。
 */
function dogLegStair(group: THREE.Group, rise: number) {
  const { flightA, flightB, yEntry, yLanding, yBack, steps } = STAIR;
  const treadDepth = (yEntry - yLanding) / steps;
  const stepRise = rise / (steps * 2);
  const tread = new THREE.MeshStandardMaterial({ color: 0xb9af9d, roughness: 0.75 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x7d766a, roughness: 0.55, metalness: 0.25 });
  const rail = new THREE.MeshStandardMaterial({ color: 0x8f887d, roughness: 0.5, metalness: 0.3 });

  const flight = (x0: number, x1: number, startY: number, endY: number, baseHeight: number, outerSign: number) => {
    const width = x1 - x0; const cx = worldX((x0 + x1) / 2);
    const dir = Math.sign(endY - startY) || 1;
    for (let i = 0; i < steps; i++) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 0.05, treadDepth), tread);
      mesh.position.set(cx, baseHeight + (i + 1) * stepRise - 0.025, worldZ(startY + dir * (i + 0.5) * treadDepth));
      mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
    }
    const dy = steps * stepRise; const dz = endY - startY;
    const length = Math.hypot(dy, dz); const angle = Math.atan2(-dy, dz);
    const midY = baseHeight + dy / 2; const midZ = worldZ((startY + endY) / 2);
    for (const side of [-1, 1]) {
      const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, length), steel);
      stringer.position.set(cx + side * (width / 2 - 0.03), midY - 0.16, midZ); stringer.rotation.x = angle; group.add(stringer);
    }
    const handrail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, length), rail);
    handrail.position.set(cx + outerSign * (width / 2 - 0.02), midY + 0.95, midZ); handrail.rotation.x = angle; group.add(handrail);
    for (const t of [0, 0.5, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.95, 0.04), rail);
      post.position.set(cx + outerSign * (width / 2 - 0.02), baseHeight + dy * t + 0.475, worldZ(startY + (endY - startY) * t));
      group.add(post);
    }
  };

  flight(flightA.x0, flightA.x1, yEntry, yLanding, 0, -1);
  flight(flightB.x0, flightB.x1, yLanding, yEntry, rise / 2, 1);

  const landingWidth = flightB.x1 - flightA.x0;
  const landing = new THREE.Mesh(new THREE.BoxGeometry(landingWidth, 0.08, yLanding - yBack), tread);
  landing.position.set(worldX((flightA.x0 + flightB.x1) / 2), rise / 2 - 0.04, worldZ((yLanding + yBack) / 2));
  landing.castShadow = true; landing.receiveShadow = true; group.add(landing);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(landingWidth, 0.05, 0.05), rail);
  guard.position.set(worldX((flightA.x0 + flightB.x1) / 2), rise / 2 + 0.95, worldZ(yBack + 0.03)); group.add(guard);
  for (const x of [flightA.x0 + 0.03, (flightA.x1 + flightB.x0) / 2, flightB.x1 - 0.03]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.95, 0.04), rail);
    post.position.set(worldX(x), rise / 2 + 0.475, worldZ(yBack + 0.03)); group.add(post);
  }
  coreFrame(group, flightA.x0 - 0.15, flightB.x1 + 0.15, yBack - 0.1, yEntry + 0.2, rise);
}

/** 电梯井：四角立柱 + 顶部圈梁 + 西侧门框与半透明门扇，井道三面为极淡玻璃。 */
function elevatorCore(group: THREE.Group, height: number) {
  const { x0, x1, y0, y1 } = ELEVATOR.shaft;
  coreFrame(group, x0, x1, y0, y1, height);
  const steel = new THREE.MeshStandardMaterial({ color: 0x7f8a8c, roughness: 0.42, metalness: 0.35 });
  const midY = (y0 + y1) / 2;
  const header = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, y1 - y0 - 0.1), steel);
  header.position.set(worldX(x0), 2.26, worldZ(midY)); group.add(header);
  for (const dy of [-0.34, 0.34]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.12, 0.64),
      new THREE.MeshStandardMaterial({ color: 0xb9c6c8, transparent: true, opacity: 0.4, roughness: 0.25, metalness: 0.2, depthWrite: false }));
    door.position.set(worldX(x0), 1.08, worldZ(midY + dy)); group.add(door);
  }
  const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.07, 0.34),
    new THREE.MeshStandardMaterial({ color: 0x2f3436, emissive: 0xd6a83c, emissiveIntensity: 0.9 }));
  indicator.position.set(worldX(x0) - 0.05, 2.26, worldZ(midY)); group.add(indicator);
  const glassMaterial = new THREE.MeshStandardMaterial({ color: 0xdfe9e6, transparent: true, opacity: 0.07, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide });
  const north = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, height, 0.03), glassMaterial);
  north.position.set(worldX((x0 + x1) / 2), height / 2, worldZ(y1)); group.add(north);
  const south = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, height, 0.03), glassMaterial);
  south.position.set(worldX((x0 + x1) / 2), height / 2, worldZ(y0)); group.add(south);
  const pad = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 - 0.1, y1 - y0 - 0.1),
    new THREE.MeshStandardMaterial({ color: 0xcfd6d4, roughness: 0.9 }));
  pad.rotation.x = -Math.PI / 2; pad.position.set(worldX((x0 + x1) / 2), 0.012, worldZ(midY)); group.add(pad);
}

/** 区域功能点：服务台、电梯井、折返楼梯与入口地垫，帮助读者把导航节点与场景对应起来。 */
function addAmenities(group: THREE.Group, levelNo: number) {
  // 服务台正面朝向建筑内部（西侧）。
  const counter = new THREE.Group();
  counter.position.set(worldX(SERVICE_DESK.x), 0, worldZ(SERVICE_DESK.y)); counter.rotation.y = -Math.PI / 2;
  const body = new THREE.Mesh(roundedBox(2.3, 0.92, 0.9, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x8f7b5f, roughness: 0.72 }));
  body.position.y = 0.46; body.castShadow = true; counter.add(body);
  const top = new THREE.Mesh(roundedBox(2.46, 0.07, 1.06, 0.03),
    new THREE.MeshStandardMaterial({ color: 0xf4ecdc, roughness: 0.45 }));
  top.position.y = 0.955; counter.add(top);
  const inset = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.5, 0.03),
    new THREE.MeshStandardMaterial({ color: 0x6f6049, roughness: 0.8 }));
  inset.position.set(0, 0.45, 0.46); counter.add(inset);
  const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x303638, roughness: 0.35, emissive: 0x35525a, emissiveIntensity: 0.3 }));
  monitor.position.set(-0.45, 1.22, 0.05); counter.add(monitor);
  const monitorStand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.06), new THREE.MeshStandardMaterial({ color: COLORS.metal, roughness: 0.5 }));
  monitorStand.position.set(-0.45, 1.05, 0.05); counter.add(monitorStand);
  group.add(counter);

  elevatorCore(group, FLOOR_GAP);
  // 顶层没有再向上的梯段，只保留洞口、护栏与核心筒框架；一层与二层各有一座完整折返楼梯。
  if (levelNo < 3) dogLegStair(group, FLOOR_GAP);
  else coreFrame(group, STAIR.flightA.x0 - 0.15, STAIR.flightB.x1 + 0.15, STAIR.yBack - 0.1, STAIR.yEntry + 0.2, FLOOR_GAP);
  if (levelNo >= 2) {
    const hole = CORE_HOLES[0];
    for (let i = 0; i < hole.length - 1; i++) {
      if (i === 2) continue;  // 北侧为上下梯口，保持敞开
      group.add(glassRail(hole[i], hole[i + 1], 0.92, 0.2));
    }
    const shaft = CORE_HOLES[1];
    for (let i = 0; i < shaft.length - 1; i++) {
      if (i === 3) continue;  // 西侧为电梯门
      group.add(glassRail(shaft[i], shaft[i + 1], 0.92, 0.2));
    }
  }

  const mat = new THREE.Mesh(roundedBox(1.5, 0.03, 2.2, 0.012),
    new THREE.MeshStandardMaterial({ color: 0x9db3a0, roughness: 1 }));
  mat.position.set(worldX(ENTRANCE.x), 0.02, worldZ(ENTRANCE.y)); group.add(mat);

  // 核心筒与功能点标识牌：把导航节点名称直接标在场景里。
  const tags: [string, number, number, number][] = [
    ["电梯", ELEVATOR.node.x, ELEVATOR.node.y, 2.75],
    ["楼梯", STAIR.node.x, (STAIR.yBack + STAIR.yEntry) / 2, 2.75],
    ["服务台", SERVICE_DESK.x, SERVICE_DESK.y, 1.85],
    ["主入口", ENTRANCE.x + 0.9, ENTRANCE.y, 1.6],
  ];
  for (const [text, x, y, height] of tags) {
    const tag = textSprite(text, "light");
    tag.scale.set(1.55, 0.38, 1);
    tag.position.set(worldX(x), height, worldZ(y)); group.add(tag);
  }
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Sprite) {
      object.geometry?.dispose();
      const material = object.material as THREE.Material | THREE.Material[];
      for (const item of Array.isArray(material) ? material : [material]) {
        const texture = (item as THREE.Material & { map?: THREE.Texture | null }).map;
        texture?.dispose();
        item?.dispose();
      }
    }
  });
}

function textSprite(text: string, tone: "dark" | "light" = "dark"): THREE.Sprite {
  const canvas = document.createElement("canvas"); canvas.width = 360; canvas.height = 88;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath(); ctx.roundRect(3, 3, 354, 82, 12);
  if (tone === "dark") {
    ctx.fillStyle = "rgba(38,38,38,0.92)"; ctx.fill();
    ctx.fillStyle = "#fdfaf6";
  } else {
    ctx.fillStyle = "rgba(253,250,246,0.94)"; ctx.fill();
    ctx.strokeStyle = "rgba(38,38,38,0.55)"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = "#262626";
  }
  ctx.font = "600 29px 'Noto Sans CJK SC', sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, 180, 45);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.scale.set(3.25, 0.79, 1); return sprite;
}

function floorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas"); canvas.width = 256; canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f3ede2"; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    ctx.fillStyle = (i + j) % 2 === 0 ? "rgba(255,255,255,0.16)" : "rgba(120,104,82,0.035)";
    ctx.fillRect(i * 64 + 1, j * 64 + 1, 62, 62);
  }
  ctx.strokeStyle = "rgba(122,110,94,0.22)"; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 64); ctx.lineTo(256, i * 64); ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(0.5, 0.5); texture.anisotropy = 4;
  return texture;
}

function chair(seat: Seat, center: PlanPoint | null, selected: boolean): THREE.Group {
  const group = new THREE.Group();
  group.userData.seatId = seat.seatId;
  group.position.set(worldX(seat.x), 0, worldZ(seat.y));
  // 局部 +Z 为椅背方向；桌组存在时始终背向桌心，保证筛选后的座椅也不会转向。
  group.rotation.y = center ? Math.atan2(seat.x - center.x, seat.y - center.y) : 0;
  const color = selected ? COLORS.selected : COLORS[seat.displayStatus];
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.68, metalness: 0.02 });
  const dark = new THREE.MeshStandardMaterial({ color: COLORS.metal, roughness: 0.8, metalness: 0.2 });
  const cushion = new THREE.Mesh(roundedBox(0.70, 0.13, 0.66, 0.05), material);
  cushion.position.y = 0.535; cushion.castShadow = true; cushion.receiveShadow = true; group.add(cushion);
  const back = new THREE.Mesh(roundedBox(0.70, 0.60, 0.10, 0.045), material);
  // 椅背略向外倾，避免顶部向桌沿内扣造成穿模。
  back.position.set(0, 0.89, 0.345); back.rotation.x = 0.11; back.castShadow = true; group.add(back);
  for (const x of [-0.24, 0.24]) {
    const support = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.34, 0.035), dark);
    support.position.set(x, 0.69, 0.30); support.rotation.x = 0.11; group.add(support);
  }
  for (const x of [-0.25, 0.25]) for (const z of [-0.23, 0.23]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.034, 0.47, 8), dark);
    leg.position.set(x, 0.235, z); leg.castShadow = true; group.add(leg);
  }
  // 不可见的拾取代理：把可点击范围放大到整把椅子，避免点到椅背缝隙时落空。
  const proxy = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.25, 0.86), new THREE.MeshBasicMaterial({ visible: false }));
  proxy.position.y = 0.62; group.add(proxy);
  return group;
}

function setLayerOpacity(root: THREE.Object3D, factor: number) {
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      if (object.userData.baseCastShadow === undefined) object.userData.baseCastShadow = object.castShadow;
      object.castShadow = factor > 0.99 && Boolean(object.userData.baseCastShadow);
    }
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Sprite)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (material.userData.baseOpacity === undefined) {
        material.userData.baseOpacity = material.opacity;
        material.userData.baseTransparent = material.transparent;
        material.userData.baseDepthWrite = material.depthWrite;
      }
      material.opacity = Number(material.userData.baseOpacity) * factor;
      material.transparent = Boolean(material.userData.baseTransparent) || factor < 0.99;
      material.depthWrite = factor > 0.99 ? Boolean(material.userData.baseDepthWrite) : false;
      material.needsUpdate = true;
    }
  });
}

function deskLamp(target: THREE.Group, x: number, z: number) {
  const metal = new THREE.MeshStandardMaterial({ color: 0x3f3d39, roughness: 0.45, metalness: 0.45 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.025, 20), metal);
  base.position.set(x, 0.815, z); target.add(base);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8), metal);
  stem.position.set(x, 0.99, z); target.add(stem);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.13, 20, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x56655a, roughness: 0.6, side: THREE.DoubleSide }));
  shade.position.set(x, 1.17, z); target.add(shade);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xfff1c4 }));
  bulb.position.set(x, 1.13, z); target.add(bulb);
}

/** 每 4 座一组的异构桌具：大厅/阅览长桌、静音隔板卡座、协作圆桌、数字工作站。 */
function zoneFurniture(target: THREE.Group, type: Zone["zoneType"], center: PlanPoint, groupSeats: Seat[]) {
  const cx = worldX(center.x); const cz = worldZ(center.y);
  if (type === "collaboration") {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.10, 48),
      new THREE.MeshStandardMaterial({ color: 0xb08a5f, roughness: 0.55 }));
    top.position.set(cx, 0.75, cz); top.castShadow = true; top.receiveShadow = true; target.add(top);
    const edge = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.018, 8, 64),
      new THREE.MeshStandardMaterial({ color: 0x7d6245, roughness: 0.6 }));
    edge.rotation.x = Math.PI / 2; edge.position.set(cx, 0.75, cz); target.add(edge);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 0.66, 16),
      new THREE.MeshStandardMaterial({ color: 0x6b5b45, roughness: 0.7 }));
    pillar.position.set(cx, 0.37, cz); pillar.castShadow = true; target.add(pillar);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.54, 0.05, 32),
      new THREE.MeshStandardMaterial({ color: 0x5b4d3c, roughness: 0.7 }));
    foot.position.set(cx, 0.035, cz); target.add(foot);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.035, 24),
      new THREE.MeshStandardMaterial({ color: 0x3f3d39, roughness: 0.4, metalness: 0.3 }));
    hub.position.set(cx, 0.82, cz); target.add(hub);
    for (const seat of groupSeats) {
      const dx = seat.x - center.x; const dy = seat.y - center.y; const length = Math.hypot(dx, dy) || 1;
      const notebook = new THREE.Mesh(roundedBox(0.36, 0.022, 0.25, 0.01),
        new THREE.MeshStandardMaterial({ color: seat.hasPower ? 0x51666a : 0x8a6f58, roughness: 0.7 }));
      notebook.position.set(cx + (dx / length) * 0.72, 0.812, cz + (dy / length) * 0.72);
      notebook.rotation.y = Math.atan2(dx, dy); target.add(notebook);
    }
    return;
  }

  const width = 2.3;
  const depth = type === "digital" ? 1.7 : 1.5;
  const top = new THREE.Mesh(roundedBox(width, 0.10, depth, 0.04),
    new THREE.MeshStandardMaterial({ color: type === "digital" ? COLORS.tableDark : type === "quiet" ? 0x94745a : COLORS.table, roughness: 0.62 }));
  // 桌面底面 0.70m，高于坐垫顶面 0.60m；端部椅背位于 1.60m 以外，不再穿过桌沿。
  top.position.set(cx, 0.75, cz); top.castShadow = true; top.receiveShadow = true; target.add(top);
  const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x4f4a43, roughness: 0.6, metalness: 0.35 });
  for (const x of [-0.93, 0.93]) for (const z of [-(depth / 2 - 0.16), depth / 2 - 0.16]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.70, 0.07), frameMaterial);
    leg.position.set(cx + x, 0.35, cz + z); leg.castShadow = true; target.add(leg);
  }
  for (const x of [-0.93, 0.93]) {
    const stretcher = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, depth - 0.32), frameMaterial);
    stretcher.position.set(cx + x, 0.16, cz); target.add(stretcher);
  }

  if (type === "quiet") {
    const felt = new THREE.MeshStandardMaterial({ color: 0x7f8f78, roughness: 0.95 });
    const divider = new THREE.Mesh(roundedBox(2.16, 0.46, 0.05, 0.02), felt);
    divider.position.set(cx, 1.03, cz); divider.castShadow = true; target.add(divider);
    deskLamp(target, cx - 0.56, cz + 0.17);
    deskLamp(target, cx + 0.56, cz - 0.17);
  } else if (type === "digital") {
    for (const seat of groupSeats) {
      const dx = seat.x - center.x; const dy = seat.y - center.y; const length = Math.hypot(dx, dy) || 1;
      const ux = dx / length; const uz = dy / length;
      const sideSeat = Math.abs(ux) > 0.5;
      const monitorDistance = sideSeat ? 0.62 : 0.50;
      const mx = cx + ux * monitorDistance; const mz = cz + uz * monitorDistance;
      const rotationY = Math.atan2(dx, dy);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.20, 0.06), frameMaterial);
      stand.position.set(mx, 0.90, mz); target.add(stand);
      const foot = new THREE.Mesh(roundedBox(0.26, 0.02, 0.18, 0.008), frameMaterial);
      foot.position.set(mx, 0.81, mz); foot.rotation.y = rotationY; target.add(foot);
      const screen = new THREE.Mesh(roundedBox(0.58, 0.36, 0.045, 0.015),
        new THREE.MeshStandardMaterial({ color: 0x2f3436, roughness: 0.3, emissive: 0x3d6068, emissiveIntensity: 0.42 }));
      screen.position.set(mx, 1.13, mz); screen.rotation.y = rotationY; screen.castShadow = true; target.add(screen);
      const keyboard = new THREE.Mesh(roundedBox(0.42, 0.02, 0.14, 0.008),
        new THREE.MeshStandardMaterial({ color: 0xdad7cf, roughness: 0.6 }));
      keyboard.position.set(cx + ux * (monitorDistance + 0.25), 0.812, cz + uz * (monitorDistance + 0.25));
      keyboard.rotation.y = rotationY; target.add(keyboard);
    }
  } else {
    const power = new THREE.Mesh(roundedBox(0.92, 0.024, 0.12, 0.01),
      new THREE.MeshStandardMaterial({ color: 0x3f3d39, roughness: 0.45, metalness: 0.3 }));
    power.position.set(cx, 0.812, cz); target.add(power);
    if (groupSeats.some((seat) => seat.hasLamp)) {
      deskLamp(target, cx - 0.62, cz + 0.22);
      deskLamp(target, cx + 0.62, cz - 0.22);
    }
  }
}

const LibraryScene = forwardRef<SceneHandle, Props>(function LibraryScene(
  { seats, floors, floorId, selectedSeatId, onSelect, route, segmentIndex = 0, navigating = false, onSegmentComplete }, ref,
) {
  const mountRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const selectRef = useRef(onSelect);
  const completeRef = useRef(onSegmentComplete);
  const floorsRef = useRef(floors);
  const [failed, setFailed] = useState(false);

  // 场景只在挂载时搭建一次；回调与楼层数据通过 ref 同步给场景内部的闭包。
  useEffect(() => {
    selectRef.current = onSelect;
    completeRef.current = onSegmentComplete;
    floorsRef.current = floors;
  });

  useImperativeHandle(ref, () => ({
    zoomIn: () => apiRef.current?.zoomIn(), zoomOut: () => apiRef.current?.zoomOut(),
    reset: () => apiRef.current?.reset(), topView: () => apiRef.current?.topView(),
  }), []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch { setFailed(true); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.06;
    renderer.domElement.setAttribute("aria-label", "三层图书馆三维座位总览；当前楼层实体显示，其余楼层半透明；也可使用座位列表选择");
    renderer.domElement.setAttribute("role", "img");
    mount.appendChild(renderer.domElement);

    const orderedFloors = [...floorsRef.current].sort((a, b) => a.levelNo - b.levelNo);
    const elevations = new Map<number, number>(orderedFloors.map((floor, index) => [floor.floorId, index * FLOOR_GAP]));
    const homeY = Math.max(0, (orderedFloors.length - 1) * FLOOR_GAP / 2);
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0xe6e1d6);
    scene.fog = new THREE.Fog(0xe6e1d6, 62, 118);
    const camera = new THREE.OrthographicCamera(-16, 16, 14, -14, 0.1, 200);
    // 默认相机从西北侧天井上方斜俯视：近侧幕墙自动剖切，远侧书架与白板正面朝向镜头。
    camera.position.set(-20, 34 + homeY, 20);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, homeY, 0); controls.enableDamping = true; controls.dampingFactor = 0.07;
    controls.minZoom = 0.6; controls.maxZoom = 2.8; controls.maxPolarAngle = Math.PI / 2.12;
    controls.minPolarAngle = 0.06; controls.enablePan = true; controls.update();

    scene.add(new THREE.HemisphereLight(0xfffaf0, 0x8d877b, 2.0));
    const sun = new THREE.DirectionalLight(0xfff1d2, 3.1); sun.position.set(-14, 36, 12);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -26; sun.shadow.camera.right = 26; sun.shadow.camera.top = 26; sun.shadow.camera.bottom = -26;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xdce8e2, 0.9); fill.position.set(18, 20, -14); scene.add(fill);

    // 场地与基座让建筑落地，不再像三块悬空楼板。
    const ground = new THREE.Mesh(new THREE.CircleGeometry(58, 72),
      new THREE.MeshStandardMaterial({ color: 0xdad4c8, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.62; ground.receiveShadow = true; scene.add(ground);
    const plinth = new THREE.Mesh(roundedBox(PLAN.width + 2.6, 0.24, PLAN.depth + 2.6, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xc9c1b3, roughness: 0.92 }));
    plinth.position.y = -0.50; plinth.receiveShadow = true; plinth.castShadow = true; scene.add(plinth);
    const walkway = new THREE.Mesh(roundedBox(4.2, 0.08, 3.0, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xbfc8bd, roughness: 0.95 }));
    walkway.position.set(worldX(-1.8), -0.56, worldZ(ENTRANCE.y)); walkway.receiveShadow = true; scene.add(walkway);

    const floorGroups = new Map<number, THREE.Group>();
    const seatGroups = new Map<number, THREE.Group>();
    const furnitureGroups = new Map<number, THREE.Group>();
    const sharedFloorTexture = floorTexture();
    const slabSideMaterial = new THREE.MeshStandardMaterial({ color: COLORS.slab, roughness: 0.9 });
    const bookPalette = [0x8c9a83, 0xc59e63, 0xa86f58, 0x6f8383, 0xd5c6a5, 0x9a7fa0];
    for (const floorData of orderedFloors) {
      const floorGroup = new THREE.Group();
      floorGroup.position.y = elevations.get(floorData.floorId) || 0;
      floorGroup.userData.floorId = floorData.floorId;
      scene.add(floorGroup); floorGroups.set(floorData.floorId, floorGroup);

      // 楼板按真实轮廓拉伸；2F/3F 轮廓带天井洞口与核心筒洞口，可从上方直视下层。
      if (floorData.outline.length >= 4) {
        const shape = toShape(floorData.outline);
        if (floorData.atrium?.length) shape.holes.push(toPath(floorData.atrium));
        if (floorData.levelNo >= 2) for (const hole of CORE_HOLES) shape.holes.push(toPath(hole));
        const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: false }),
          [new THREE.MeshStandardMaterial({ color: COLORS.floor, map: sharedFloorTexture, roughness: 0.9 }), slabSideMaterial]);
        slab.rotation.x = -Math.PI / 2; slab.position.y = -0.38; slab.receiveShadow = true; slab.castShadow = true; floorGroup.add(slab);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry, 30),
          new THREE.LineBasicMaterial({ color: COLORS.edge, transparent: true, opacity: 0.42 }));
        edges.rotation.copy(slab.rotation); edges.position.copy(slab.position); floorGroup.add(edges);
      }

      // 区域地毯与名称标签：L 形边界同样按真实多边形绘制。
      for (const zone of floorData.zones) {
        if (zone.boundary.length >= 4) {
          const rug = new THREE.Mesh(new THREE.ShapeGeometry(toShape(zone.boundary)),
            new THREE.MeshStandardMaterial({ color: ZONE_RUG[zone.zoneType], roughness: 1 }));
          rug.rotation.x = -Math.PI / 2; rug.position.y = 0.006; rug.receiveShadow = true; floorGroup.add(rug);
          const border = new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(zone.boundary.slice(0, -1).map((point) => new THREE.Vector3(worldX(point.x), 0.018, worldZ(point.y)))),
            new THREE.LineBasicMaterial({ color: ZONE_ACCENT[zone.zoneType], transparent: true, opacity: 0.55 }),
          );
          floorGroup.add(border);
        }
        const zoneLabel = textSprite(zone.name, "light");
        zoneLabel.scale.set(2.15, 0.53, 1);
        zoneLabel.position.set(worldX(zone.labelX), 1.65, worldZ(zone.labelY)); floorGroup.add(zoneLabel);
      }

      // 天井玻璃护栏：只围绕洞口，不遮挡自上而下的视线。
      if (floorData.atrium?.length) {
        const ring = floorData.atrium;
        for (let i = 0; i < ring.length - 1; i++) floorGroup.add(glassRail(ring[i], ring[i + 1], 0.92, 0.16));
      }

      // 异构陈设。书架局部 +Z 为取书面：1F 北墙朝南，2F 南墙朝北、北墙朝南。
      if (floorData.levelNo === 1) {
        for (const x of [7.6, 12.2, 17.6]) bookshelf(floorGroup, worldX(x), worldZ(15.72), Math.PI, bookPalette);
      } else if (floorData.levelNo === 2) {
        for (const x of [9.6, 13.2, 16.8]) bookshelf(floorGroup, worldX(x), worldZ(0.28), 0, bookPalette);
        bookshelf(floorGroup, worldX(12.2), worldZ(15.72), Math.PI, bookPalette);
      } else {
        const board = new THREE.Group();
        board.position.set(worldX(12.2), 0, worldZ(15.7)); board.rotation.y = Math.PI;
        const frame = new THREE.Mesh(roundedBox(3.36, 1.66, 0.05, 0.02),
          new THREE.MeshStandardMaterial({ color: 0x8d867b, roughness: 0.55 }));
        frame.position.set(0, 1.7, -0.04); board.add(frame);
        const surface = new THREE.Mesh(roundedBox(3.2, 1.5, 0.05, 0.015),
          new THREE.MeshStandardMaterial({ color: 0xf7f8f4, roughness: 0.3 }));
        surface.position.set(0, 1.7, 0); surface.castShadow = true; board.add(surface);
        const tray = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.04, 0.12),
          new THREE.MeshStandardMaterial({ color: 0x8d867b, roughness: 0.55 }));
        tray.position.set(0, 0.93, 0.08); board.add(tray);
        for (const [x, y, color] of [[-1.1, 1.95, 0xf2d98a], [-0.72, 1.83, 0xc9dccf], [0.82, 1.9, 0xe9b9a0], [1.12, 1.55, 0xbfd3d6]]) {
          const note = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.012),
            new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
          note.position.set(x, y, 0.035); board.add(note);
        }
        floorGroup.add(board);
        for (const p of [{ x: 1.2, y: 1.2 }, { x: 1.2, y: 14.8 }, { x: 21.6, y: 1.2 }, { x: 21.6, y: 14.8 }]) plant(floorGroup, worldX(p.x), worldZ(p.y), 1.08);
      }
      if (floorData.levelNo === 1) {
        plant(floorGroup, worldX(0.9), worldZ(0.9), 1.1); plant(floorGroup, worldX(6.4), worldZ(15.1), 0.95);
      }
      addAmenities(floorGroup, floorData.levelNo);
      const glow = new THREE.PointLight(0xfff0cf, 16, 30, 2);
      glow.position.set(0, 3.1, 0); floorGroup.add(glow);

      const floorLabel = textSprite(`${floorData.levelNo}F · ${floorData.name.split(" · ")[1] || floorData.name}`, "light");
      floorLabel.scale.set(2.9, 0.71, 1);
      floorLabel.position.set(-14.7, 1.0, 5.6); floorGroup.add(floorLabel);
      // 家具层只随布局变化重建；座位层随筛选和预约状态刷新，二者分离避免筛选时桌子漂移。
      const furnitureGroup = new THREE.Group(); floorGroup.add(furnitureGroup); furnitureGroups.set(floorData.floorId, furnitureGroup);
      const seatsGroup = new THREE.Group(); floorGroup.add(seatsGroup); seatGroups.set(floorData.floorId, seatsGroup);
    }

    const stackHeight = Math.max(0, (orderedFloors.length - 1) * FLOOR_GAP);
    // 外墙采用“动态剖切”：相机所在一侧的幕墙自动淡出，远侧保留细框作为建筑背景，
    // 因此无论怎样旋转，靠近镜头的立柱和横梁都不会挡住座位。
    const facadeSegments: { group: THREE.Group; center: THREE.Vector3; normal: THREE.Vector3; materials: { material: THREE.Material; opacity: number; depthWrite: boolean }[] }[] = [];
    const facadeOutline = orderedFloors[0]?.outline || [];
    const wallHeight = stackHeight + 3.2;
    const uniqueOutline = facadeOutline.slice(0, -1);
    const planCenter = uniqueOutline.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
    planCenter.x /= Math.max(1, uniqueOutline.length); planCenter.y /= Math.max(1, uniqueOutline.length);
    for (let i = 0; i < facadeOutline.length - 1; i++) {
      const a = facadeOutline[i]; const b = facadeOutline[i + 1];
      const dx = b.x - a.x; const dy = b.y - a.y; const length = Math.hypot(dx, dy);
      if (length < 0.01) continue;
      const angle = -Math.atan2(dy, dx);
      const cx = worldX((a.x + b.x) / 2); const cz = worldZ((a.y + b.y) / 2);
      let nx = -dy / length; let ny = dx / length;
      if (nx * ((a.x + b.x) / 2 - planCenter.x) + ny * ((a.y + b.y) / 2 - planCenter.y) < 0) { nx = -nx; ny = -ny; }

      // 低矮基座始终保留，交代建筑边界但不遮挡室内。
      const curb = new THREE.Mesh(new THREE.BoxGeometry(length, 0.16, 0.18),
        new THREE.MeshStandardMaterial({ color: 0xbfb7a9, roughness: 0.9 }));
      curb.position.set(cx, -0.30, cz); curb.rotation.y = angle; curb.receiveShadow = true; scene.add(curb);

      const segment = new THREE.Group(); scene.add(segment);
      const materials: { material: THREE.Material; opacity: number; depthWrite: boolean }[] = [];
      const glassMaterial = new THREE.MeshStandardMaterial({ color: 0xdfe9e6, transparent: true, opacity: 0.03, roughness: 0.08, depthWrite: false, side: THREE.DoubleSide });
      const glass = new THREE.Mesh(new THREE.BoxGeometry(length, wallHeight, 0.03), glassMaterial);
      glass.position.set(cx, wallHeight / 2, cz); glass.rotation.y = angle; segment.add(glass);
      materials.push({ material: glassMaterial, opacity: 0.03, depthWrite: false });
      const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x9a948a, roughness: 0.55, metalness: 0.2, transparent: true, opacity: 0.55 });
      materials.push({ material: frameMaterial, opacity: 0.55, depthWrite: true });
      const mullions = Math.max(1, Math.round(length / 4.33));
      for (let m = 0; m <= mullions; m++) {
        const t = m / mullions;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.045, wallHeight, 0.045), frameMaterial);
        post.position.set(worldX(a.x + dx * t), wallHeight / 2, worldZ(a.y + dy * t)); segment.add(post);
      }
      for (const beamY of [...orderedFloors.map((f) => (elevations.get(f.floorId) || 0) - 0.04), wallHeight]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(length, 0.05, 0.05), frameMaterial);
        beam.position.set(cx, beamY, cz); beam.rotation.y = angle; segment.add(beam);
      }
      facadeSegments.push({ group: segment, center: new THREE.Vector3(cx, 0, cz), normal: new THREE.Vector3(nx, 0, ny), materials });
    }
    const updateFacade = () => {
      for (const segment of facadeSegments) {
        const toCameraX = camera.position.x - segment.center.x; const toCameraZ = camera.position.z - segment.center.z;
        const distance = Math.hypot(toCameraX, toCameraZ) || 1;
        const facing = (toCameraX * segment.normal.x + toCameraZ * segment.normal.z) / distance;
        const visibility = 1 - THREE.MathUtils.smoothstep(facing, 0.02, 0.32);
        segment.group.visible = visibility > 0.02;
        for (const entry of segment.materials) {
          entry.material.opacity = entry.opacity * visibility;
          entry.material.depthWrite = entry.depthWrite && visibility > 0.6;
        }
      }
    };

    // 路线与选中高亮都放在场景根节点下，不受楼层半透明化影响。
    let routeGroup = new THREE.Group(); scene.add(routeGroup);
    const highlightGroup = new THREE.Group(); scene.add(highlightGroup);
    let activePath: PolylinePath | null = null;
    let transitionPath: PolylinePath | null = null;
    let walker: THREE.Mesh | null = null;
    let progress = 0; let routeAnimating = false; let completionNotified = false;
    let phase: "segment" | "transition" = "segment";
    let lastRoute: NavigationRoute | null | undefined;
    let lastSegmentIndex = -1;
    let activeFloorId = floorId;
    // 缓存见过的完整座位布局。筛选接口只返回命中座位，但桌具始终按完整桌组生成。
    const layoutSeats = new Map<number, Seat>();
    const tableCenters = new Map<string, PlanPoint>();
    let layoutSignature = "";

    const updateSeats = (nextSeats: Seat[], selected: number | null, nextActiveFloorId: number) => {
      activeFloorId = nextActiveFloorId;
      const zoneFloor = new Map<number, number>();
      const zoneTypes = new Map<number, Zone["zoneType"]>();
      for (const floor of floorsRef.current) for (const zone of floor.zones) {
        zoneFloor.set(zone.zoneId, floor.floorId); zoneTypes.set(zone.zoneId, zone.zoneType);
      }

      for (const seat of nextSeats) layoutSeats.set(seat.seatId, seat);
      const signature = [...layoutSeats.values()]
        .sort((a, b) => a.seatId - b.seatId)
        .map((seat) => `${seat.seatId}:${seat.zoneId}:${seat.seatCode}:${seat.x}:${seat.y}`)
        .join("|");
      if (signature !== layoutSignature) {
        layoutSignature = signature;
        tableCenters.clear();
        for (const group of furnitureGroups.values()) {
          for (const child of [...group.children]) { group.remove(child); disposeObject(child); }
        }
        const grouped = new Map<string, Seat[]>();
        for (const seat of layoutSeats.values()) {
          const key = tableKey(seat);
          if (!key) continue;
          const list = grouped.get(key) || []; list.push(seat); grouped.set(key, list);
        }
        for (const [key, groupSeats] of grouped) {
          const layout = tableLayout(groupSeats);
          const floorId = zoneFloor.get(groupSeats[0].zoneId);
          const target = floorId ? furnitureGroups.get(floorId) : undefined;
          if (!layout || !target) continue;
          tableCenters.set(key, layout.center);
          zoneFurniture(target, zoneTypes.get(groupSeats[0].zoneId) || "general", layout.center, layout.seats);
        }
      }

      for (const group of seatGroups.values()) {
        for (const child of [...group.children]) { group.remove(child); disposeObject(child); }
      }
      for (const seat of nextSeats) {
        const id = zoneFloor.get(seat.zoneId);
        const target = id ? seatGroups.get(id) : undefined;
        if (!target) continue;
        const key = tableKey(seat);
        const center = key ? tableCenters.get(key) || null : null;
        target.add(chair(seat, center, seat.seatId === selected));
      }

      // 选中高亮挂在场景根节点：即使目标层被半透明化，光环与编号牌也始终清晰可见。
      for (const child of [...highlightGroup.children]) { highlightGroup.remove(child); disposeObject(child); }
      const chosen = selected === null ? undefined : nextSeats.find((seat) => seat.seatId === selected) || layoutSeats.get(selected);
      const chosenFloor = chosen ? zoneFloor.get(chosen.zoneId) : undefined;
      if (chosen && chosenFloor !== undefined) {
        const base = elevations.get(chosenFloor) || 0;
        const px = worldX(chosen.x); const pz = worldZ(chosen.y);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.74, 48),
          new THREE.MeshBasicMaterial({ color: 0xd0a71c, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(px, base + 0.05, pz); ring.renderOrder = 30; highlightGroup.add(ring);
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.9, 10),
          new THREE.MeshBasicMaterial({ color: 0xf2e297, transparent: true, opacity: 0.7, depthTest: false, depthWrite: false }));
        beam.position.set(px, base + 1.05, pz); beam.renderOrder = 30; highlightGroup.add(beam);
        const label = textSprite(chosen.seatCode);
        label.position.set(px, base + 2.25, pz); label.renderOrder = 31; highlightGroup.add(label);
      }

      for (const [id, group] of floorGroups) setLayerOpacity(group, id === activeFloorId ? 1 : GHOST_OPACITY);
      mount.dataset.activeFloor = String(activeFloorId);
      mount.dataset.visibleFloors = String(floorGroups.size);
      mount.dataset.selectedSeat = selected === null ? "" : String(selected);
    };

    const updateRoute = (nextRoute: NavigationRoute | null | undefined, animate: boolean, nextSegmentIndex: number) => {
      if (nextRoute === lastRoute && nextSegmentIndex === lastSegmentIndex) {
        routeAnimating = animate;
        return;
      }
      lastRoute = nextRoute; lastSegmentIndex = nextSegmentIndex;
      scene.remove(routeGroup); disposeObject(routeGroup); routeGroup = new THREE.Group(); scene.add(routeGroup);
      activePath = null; transitionPath = null; walker = null;
      routeAnimating = animate; progress = 0; completionNotified = false; phase = "segment";
      if (!nextRoute?.segments.length) {
        delete mount.dataset.routeMode; delete mount.dataset.routeSegment;
        return;
      }
      const currentIndex = Math.max(0, Math.min(nextSegmentIndex, nextRoute.segments.length - 1));
      const routePoint = (point: { x: number; y: number }, floorId: number) =>
        new THREE.Vector3(worldX(point.x), (elevations.get(floorId) || 0) + ROUTE_LIFT, worldZ(point.y));
      const dedupe = (points: THREE.Vector3[]) =>
        points.filter((point, index) => index === 0 || point.distanceTo(points[index - 1]) > 1e-3);

      /** 折线带：当前路段额外叠一层不参与深度测试的“透视”副本，被楼板或家具挡住时仍可辨认。 */
      const addRibbon = (points: THREE.Vector3[], active: boolean) => {
        if (points.length < 2) return;
        const outlineGeometry = ribbonGeometry(points, active ? 0.46 : 0.3);
        const lineGeometry = ribbonGeometry(points, active ? 0.3 : 0.18);
        const layers = active
          ? [
              { geometry: outlineGeometry, color: COLORS.ink, opacity: 0.8, order: 8, depthTest: true },
              { geometry: lineGeometry, color: COLORS.route, opacity: 1, order: 9, depthTest: true },
              { geometry: outlineGeometry, color: COLORS.ink, opacity: 0.32, order: 18, depthTest: false },
              { geometry: lineGeometry, color: COLORS.route, opacity: 0.5, order: 19, depthTest: false },
            ]
          : [
              { geometry: outlineGeometry, color: COLORS.ink, opacity: 0.22, order: 6, depthTest: true },
              { geometry: lineGeometry, color: 0xb9ad7e, opacity: 0.5, order: 7, depthTest: true },
            ];
        for (const layer of layers) {
          const mesh = new THREE.Mesh(layer.geometry, new THREE.MeshBasicMaterial({
            color: layer.color, transparent: true, opacity: layer.opacity, depthWrite: false,
            depthTest: layer.depthTest, side: THREE.DoubleSide,
          }));
          mesh.renderOrder = layer.order; routeGroup.add(mesh);
        }
      };
      const addVertical = (a: THREE.Vector3, b: THREE.Vector3, active: boolean) => {
        const height = Math.abs(b.y - a.y);
        if (height < 1e-3) return;
        for (const [radius, color, opacity, order, depthTest] of active
          ? [[0.14, COLORS.ink, 0.8, 8, true], [0.09, COLORS.route, 1, 9, true], [0.09, COLORS.route, 0.5, 19, false]] as const
          : [[0.07, 0xb9ad7e, 0.5, 7, true]] as const) {
          const tube = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 12, 1, true),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest, side: THREE.DoubleSide }));
          tube.position.set(a.x, (a.y + b.y) / 2, a.z); tube.renderOrder = order; routeGroup.add(tube);
        }
      };
      const addArrows = (path: PolylinePath) => {
        const step = 2.2;
        const count = Math.floor(path.total / step);
        const geometry = arrowGeometry(0.44);
        for (let i = 0; i < count; i++) {
          const t = (i + 0.5) * step / path.total;
          if (t < 0.04 || t > 0.96) continue;
          const point = path.at(t); const ahead = path.at(Math.min(1, t + 0.02));
          if (ahead.distanceTo(point) < 1e-4) continue;
          const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
            color: COLORS.ink, transparent: true, opacity: 0.78, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
          }));
          mesh.position.copy(point); mesh.position.y += 0.015;
          mesh.rotation.y = Math.atan2(ahead.x - point.x, ahead.z - point.z);
          mesh.renderOrder = 20; routeGroup.add(mesh);
        }
      };
      const addEndpoint = (point: THREE.Vector3, radius: number, active: boolean) => {
        const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 32), new THREE.MeshBasicMaterial({
          color: active ? COLORS.route : 0xb9ad7e, transparent: true, opacity: active ? 1 : 0.55,
          depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        }));
        disc.rotation.x = -Math.PI / 2; disc.position.copy(point); disc.position.y += 0.02; disc.renderOrder = 21; routeGroup.add(disc);
        const ring = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 0.1, 40), new THREE.MeshBasicMaterial({
          color: COLORS.ink, transparent: true, opacity: active ? 0.85 : 0.3,
          depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        }));
        ring.rotation.x = -Math.PI / 2; ring.position.copy(point); ring.position.y += 0.024; ring.renderOrder = 22; routeGroup.add(ring);
      };
      /**
       * 折返楼梯的竖向路线：每上一层都要走完「A 跑 → 休息平台 → B 跑」一个来回，
       * 跨 N 层就是 N 个来回、2N 条梯段折线（1F→3F 为 4 条）；层间在梯口平台换到下一跑起点。
       * 下行时把上行折线整体反向：先下 B 跑、再下 A 跑。梯段两端抬升半级踏步高，
       * 使折线落在踏步顶面连线上，而不是穿进踏步下方。
       */
      const stairPath = (fromFloorId: number, toFloorId: number) => {
        const order = orderedFloors.map((floor) => floor.floorId);
        const fromIndex = order.indexOf(fromFloorId);
        const toIndex = order.indexOf(toFloorId);
        if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return [];
        const { flightA, flightB, yEntry, yLanding } = STAIR;
        const ax = (flightA.x0 + flightA.x1) / 2;
        const bx = (flightB.x0 + flightB.x1) / 2;
        const exitY = yEntry + 0.3;
        const low = Math.min(fromIndex, toIndex);
        const high = Math.max(fromIndex, toIndex);
        // 楼层表面上的点（梯口节点）：只抬 ROUTE_LIFT。
        const onFloor = (x: number, y: number, elevation: number) =>
          new THREE.Vector3(worldX(x), elevation + ROUTE_LIFT, worldZ(y));
        // 梯段与休息平台上的点：再抬半级踏步高，贴合踏步顶面连线。
        const onFlight = (x: number, y: number, elevation: number) =>
          new THREE.Vector3(worldX(x), elevation + STAIR_NOSING + ROUTE_LIFT, worldZ(y));
        const points: THREE.Vector3[] = [onFloor(STAIR.node.x, exitY, elevations.get(order[low]) || 0)];
        for (let level = low; level < high; level++) {
          const base = elevations.get(order[level]) || 0;
          const landing = base + FLOOR_GAP / 2;
          const top = base + FLOOR_GAP;
          points.push(
            onFlight(ax, yEntry, base),       // A 跑起点（本层梯口）
            onFlight(ax, yLanding, landing),  // A 跑终点 → 休息平台
            onFlight(bx, yLanding, landing),  // 平台换到 B 跑
            onFlight(bx, yEntry, top),        // B 跑终点（上一层梯口）
          );
        }
        points.push(onFloor(STAIR.node.x, exitY, elevations.get(order[high]) || 0));
        return toIndex > fromIndex ? points : points.reverse();
      };

      nextRoute.segments.forEach((segment, index) => {
        const points = dedupe(segment.points.map((point) => routePoint(point, segment.floorId)));
        const active = index === currentIndex;
        if (points.length >= 2) {
          addRibbon(points, active);
          if (active) { activePath = new PolylinePath(points); addArrows(activePath); }
        }
        if (points.length) {
          addEndpoint(points[0], active ? 0.3 : 0.2, active);
          addEndpoint(points[points.length - 1], active ? 0.42 : 0.26, active);
        }
      });

      if (nextRoute.transition) {
        const transition = nextRoute.transition;
        const fromElev = elevations.get(transition.fromFloorId) || 0;
        const toElev = elevations.get(transition.toFloorId) || 0;
        const active = currentIndex === 0;
        if (transition.kind === "stairs") {
          const points = dedupe(stairPath(transition.fromFloorId, transition.toFloorId));
          if (points.length >= 2) {
            addRibbon(points, active);
            if (active) { transitionPath = new PolylinePath(points); addArrows(transitionPath); }
          }
        } else {
          const a = new THREE.Vector3(worldX(ELEVATOR.node.x), fromElev + ROUTE_LIFT, worldZ(ELEVATOR.node.y));
          const b = new THREE.Vector3(worldX(ELEVATOR.node.x), toElev + ROUTE_LIFT, worldZ(ELEVATOR.node.y));
          addVertical(a, b, active);
          if (active) transitionPath = new PolylinePath([a, b]);
          const height = Math.abs(toElev - fromElev);
          const cabinGeometry = new THREE.BoxGeometry(1.05, height, 1.05);
          const cabin = new THREE.Mesh(cabinGeometry, new THREE.MeshBasicMaterial({
            color: COLORS.route, transparent: true, opacity: active ? 0.1 : 0.03, depthWrite: false, depthTest: false,
          }));
          cabin.position.set(a.x, (a.y + b.y) / 2, a.z); cabin.renderOrder = 5; routeGroup.add(cabin);
          const cabinEdges = new THREE.LineSegments(new THREE.EdgesGeometry(cabinGeometry), new THREE.LineBasicMaterial({
            color: COLORS.route, transparent: true, opacity: active ? 0.6 : 0.2, depthTest: false,
          }));
          cabinEdges.position.copy(cabin.position); cabinEdges.renderOrder = 6; routeGroup.add(cabinEdges);
        }
        const middle = new THREE.Vector3(
          worldX((transition.from.x + transition.to.x) / 2),
          (fromElev + toElev) / 2 + 0.4,
          worldZ((transition.from.y + transition.to.y) / 2),
        );
        const label = textSprite(transition.kind === "elevator" ? "电梯 · 跨层" : "楼梯 · 跨层");
        label.position.copy(middle); label.position.x += 1.8; label.scale.set(2.7, 0.66, 1);
        label.material.opacity = active ? 1 : 0.45; label.renderOrder = 32; routeGroup.add(label);
      }

      const activeSegment = nextRoute.segments[currentIndex];
      const startPoint = activeSegment.points[0] ? routePoint(activeSegment.points[0], activeSegment.floorId) : undefined;
      walker = new THREE.Mesh(new THREE.SphereGeometry(0.25, 20, 16),
        new THREE.MeshStandardMaterial({ color: 0xf2e297, emissive: 0x8a6d15, emissiveIntensity: 0.6, depthTest: false, transparent: true }));
      walker.renderOrder = 33;
      if (startPoint) walker.position.copy(startPoint).add(new THREE.Vector3(0, 0.3, 0));
      walker.castShadow = true; routeGroup.add(walker);
      mount.dataset.routeMode = nextRoute.transition?.kind || "same-floor";
      mount.dataset.routeSegment = String(currentIndex);
    };

    const resize = () => {
      const width = mount.clientWidth; const height = mount.clientHeight;
      if (!width || !height) return;
      const aspect = width / height; const span = aspect < 0.9 ? 24.5 : aspect > 1.2 ? 14.6 : 18.4;
      camera.left = -span * aspect; camera.right = span * aspect; camera.top = span; camera.bottom = -span;
      camera.updateProjectionMatrix(); renderer.setSize(width, height, false);
    };
    const observer = new ResizeObserver(resize); observer.observe(mount); resize();
    const raycaster = new THREE.Raycaster(); const pointer = new THREE.Vector2(); let down = { x: 0, y: 0 };
    /**
     * 拾取：三层座位一起参与射线求交，取距离镜头最近的一次命中。
     * 不再无条件优先当前楼层，因此点三楼座位不会被后面楼层“抢走”。
     */
    const hitSeat = (event: PointerEvent): number | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([...seatGroups.values()], true);
      for (const hit of hits) {
        let object: THREE.Object3D | null = hit.object;
        while (object && object.userData.seatId === undefined) object = object.parent;
        if (object?.userData.seatId !== undefined) return Number(object.userData.seatId);
      }
      return null;
    };
    const onDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY }; };
    const onUp = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return;
      const id = hitSeat(event); if (id !== null) selectRef.current(id);
    };
    const onMove = (event: PointerEvent) => { renderer.domElement.style.cursor = hitSeat(event) !== null ? "pointer" : "grab"; };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    renderer.domElement.addEventListener("pointermove", onMove);

    const reset = () => { camera.position.set(-20, 34 + homeY, 20); camera.zoom = 1; controls.target.set(0, homeY, 0); camera.updateProjectionMatrix(); controls.update(); };
    apiRef.current = {
      updateSeats, updateRoute, reset,
      zoomIn: () => { camera.zoom = Math.min(2.8, camera.zoom * 1.2); camera.updateProjectionMatrix(); },
      zoomOut: () => { camera.zoom = Math.max(0.6, camera.zoom / 1.2); camera.updateProjectionMatrix(); },
      topView: () => { camera.position.set(0, 38 + homeY, 0.01); camera.zoom = 1.05; controls.target.set(0, homeY, 0); camera.updateProjectionMatrix(); controls.update(); },
    };

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 自行累计帧间隔：不依赖 THREE.Timer 的页面可见性判定，标签页在后台时动画也不会停住。
    let lastTime: number | null = null; let firstFrame = true;
    renderer.setAnimationLoop((time) => {
      const elapsed = lastTime === null ? 0 : Math.min((time - lastTime) / 1000, 1);
      lastTime = time;
      controls.update(); updateFacade();
      if (walker) {
        if (routeAnimating && !completionNotified) {
          if (phase === "segment" && !activePath && transitionPath) { phase = "transition"; progress = 0; }
          const current = phase === "segment" ? activePath : transitionPath;
          if (!current) {
            completionNotified = true; completeRef.current?.();
          } else {
            const duration = Math.min(9, Math.max(2.5, current.total / 7));
            progress = Math.min(1, progress + elapsed / duration);
            if (progress >= 1) {
              if (phase === "segment" && transitionPath) { phase = "transition"; progress = 0; }
              else { completionNotified = true; completeRef.current?.(); }
            }
          }
        }
        const current = phase === "segment" ? activePath : transitionPath;
        if (current) {
          current.at(progress, walker.position);
          walker.position.y += 0.3 + (reduced ? 0 : Math.sin(progress * 40) * 0.03);
        }
        mount.dataset.walkerProgress = progress.toFixed(3);
        mount.dataset.walkerPhase = phase;
      }
      renderer.render(scene, camera);
      if (firstFrame) { mount.dataset.sceneReady = "true"; firstFrame = false; }
    });

    return () => {
      renderer.setAnimationLoop(null); observer.disconnect(); controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      disposeObject(scene); renderer.dispose(); renderer.domElement.remove(); apiRef.current = null;
    };
  }, []);

  useEffect(() => { apiRef.current?.updateSeats(seats, selectedSeatId, floorId); }, [seats, selectedSeatId, floorId, floors]);
  useEffect(() => { apiRef.current?.updateRoute(route, navigating, segmentIndex); }, [route, navigating, segmentIndex]);

  if (failed) {
    return <div className="scene-fallback"><strong>当前浏览器无法启动 3D 视图</strong><p>仍可通过右侧座位下拉列表完成查询、预约和导航。</p></div>;
  }
  return <div className="library-scene" ref={mountRef} data-floor={floorId} data-floor-count={floors.length} />;
});

export default LibraryScene;
