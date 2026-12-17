export type Role = "reader" | "admin";
export type SeatStatus = "available" | "reserved" | "occupied" | "maintenance" | "disabled" | "unbookable";
export type ReservationStatus = "reserved" | "checked_in" | "completed" | "cancelled" | "expired";

export interface SessionUser {
  userId: number;
  account: string;
  displayName: string;
  role: Role;
}

export interface PlanPoint { x: number; y: number }

export interface Floor {
  floorId: number;
  levelNo: number;
  name: string;
  heightM: number;
  description: string;
  /** 楼层自定义开放时间；null 表示继承馆级。 */
  openTime: string | null;
  closeTime: string | null;
  /** 实际生效开放时间（COALESCE 三级继承结果）。 */
  effectiveOpen: string;
  effectiveClose: string;
  /** 外墙轮廓与天井洞口（局部米制坐标，已闭合）。 */
  outline: PlanPoint[];
  atrium: PlanPoint[] | null;
  zones: Zone[];
}

export interface Zone {
  zoneId: number;
  name: string;
  zoneType: "quiet" | "general" | "collaboration" | "digital";
  maxBookingMinutes: number;
  isQuiet: boolean;
  description: string;
  boundary: PlanPoint[];
  labelX: number;
  labelY: number;
}

export interface ZoneAvailability {
  zoneId: number;
  floorId: number;
  totalSeats: number;
  operationalSeats: number;
  bookedSeats: number;
  freeSeats: number;
}

export interface SeatRecommendation {
  seatId: number;
  seatCode: string;
  zoneId: number;
  zoneName: string;
  zoneType: Zone["zoneType"];
  floorId: number;
  floorName: string;
  levelNo: number;
  x: number;
  y: number;
  hasPower: boolean;
  nearWindow: boolean;
  hasLamp: boolean;
  accessible: boolean;
  matchedPreferences: number;
  zoneFree: number;
  zoneTotal: number;
}

export interface Seat {
  seatId: number;
  seatCode: string;
  zoneId: number;
  zoneName: string;
  zoneType: Zone["zoneType"];
  x: number;
  y: number;
  hasPower: boolean;
  nearWindow: boolean;
  hasLamp: boolean;
  accessible: boolean;
  operationalStatus: "available" | "disabled" | "maintenance";
  bookingStatus: "reserved" | "checked_in" | null;
  displayStatus: SeatStatus;
}

export interface Reservation {
  reservationId: number;
  userId: number;
  displayName: string;
  seatId: number;
  seatCode: string;
  zoneName: string;
  floorId: number;
  levelNo: number;
  floorName: string;
  startsAt: string;
  endsAt: string;
  status: ReservationStatus;
  source: "user" | "simulation";
  checkInAt: string | null;
  checkOutAt: string | null;
}

export interface NavNode {
  nodeId: number;
  floorId: number;
  name: string;
  kind: "entrance" | "corridor" | "elevator" | "stairs" | "service";
  x: number;
  y: number;
  accessible: boolean;
}

export interface RouteSegment {
  floorId: number;
  floorName: string;
  points: { x: number; y: number }[];
  distanceM: number;
  instruction: string;
}

export type RoutePreference = "auto" | "elevator" | "stairs";

export interface RouteTransition {
  kind: "elevator" | "stairs";
  fromFloorId: number;
  toFloorId: number;
  fromFloorName: string;
  toFloorName: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  verticalDistanceM: number;
  estimatedSeconds: number;
  instruction: string;
}

export interface NavigationRoute {
  segments: RouteSegment[];
  transition: RouteTransition | null;
  totalDistanceM: number;
  estimatedSeconds: number;
  steps: string[];
  targetSeatId: number;
  targetFloorId: number;
}

export interface Stats {
  totalSeats: number;
  availableNow: number;
  activeReservations: number;
  openOrders: number;
  daily: { date: string; reservations: number; completed: number }[];
  floors: { floorId: number; name: string; seats: number; occupied: number; reservations: number }[];
}

export interface SimulationEvent {
  operation: "reserve" | "cancel" | "check_in" | "check_out" | "maintenance" | "conflict";
  message: string;
  delayMinutes: number;
  simulatedAt: string;
}

export interface UserCredit {
  violationCount: number;
  lastViolationAt: string | null;
  penaltyUntil: string | null;
  canReserve: boolean;
  creditStatus: "normal" | "warning" | "restricted";
}

export interface CreditRecord extends UserCredit {
  id: number;
  account: string;
  displayName: string;
  seatCode: string;
  startsAt: string;
  status: "expired" | "cancelled";
}

export interface BootstrapData {
  credit: UserCredit;
  user: SessionUser;
  floors: Floor[];
  reservations: Reservation[];
  stats: Stats;
  database: { engine: string; postgis: string };
}
