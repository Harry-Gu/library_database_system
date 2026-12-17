-- 席境：多楼层图书馆空座查询、导航与预约系统
-- PostgreSQL 16+ / PostGIS 3.x；全部使用原生 SQL。
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS app_user (
  user_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account       text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'admin')),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS library (
  library_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  address     text NOT NULL,
  location    geography(Point, 4326) NOT NULL,
  open_time   time NOT NULL,
  close_time  time NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (close_time > open_time)
);

CREATE TABLE IF NOT EXISTS floor (
  floor_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  library_id bigint NOT NULL REFERENCES library(library_id) ON DELETE RESTRICT,
  level_no   integer NOT NULL CHECK (level_no BETWEEN -5 AND 100),
  name       text NOT NULL,
  height_m   numeric(5,2) NOT NULL DEFAULT 3.60 CHECK (height_m > 0),
  outline    geometry(Polygon) NOT NULL,
  -- 天井洞口：NULL 表示实心平层（如一层大自习室）；非 NULL 时楼层有效楼面 = outline - atrium。
  atrium     geometry(Polygon),
  -- 楼层级开放时间：两者同时为 NULL 表示继承馆级；同时非 NULL 表示覆盖馆级。
  open_time  time,
  close_time time,
  description text NOT NULL DEFAULT '',
  UNIQUE (library_id, level_no),
  UNIQUE (library_id, name),
  CHECK ((open_time IS NULL) = (close_time IS NULL)),
  CHECK (open_time IS NULL OR close_time > open_time),
  CHECK (atrium IS NULL OR ST_Contains(outline, atrium))
);

CREATE TABLE IF NOT EXISTS zone (
  zone_id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  floor_id           bigint NOT NULL REFERENCES floor(floor_id) ON DELETE RESTRICT,
  name               text NOT NULL,
  zone_type          text NOT NULL CHECK (zone_type IN ('quiet', 'general', 'collaboration', 'digital')),
  boundary           geometry(Polygon) NOT NULL,
  max_booking_minutes integer NOT NULL DEFAULT 240 CHECK (max_booking_minutes BETWEEN 30 AND 480),
  is_quiet           boolean NOT NULL DEFAULT false,
  description        text NOT NULL DEFAULT '',
  UNIQUE (floor_id, name)
);

CREATE TABLE IF NOT EXISTS seat (
  seat_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  zone_id      bigint NOT NULL REFERENCES zone(zone_id) ON DELETE RESTRICT,
  seat_code    text NOT NULL,
  position     geometry(Point) NOT NULL,
  has_power    boolean NOT NULL DEFAULT false,
  near_window  boolean NOT NULL DEFAULT false,
  has_lamp     boolean NOT NULL DEFAULT false,
  accessible   boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'disabled', 'maintenance')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (zone_id, seat_code)
);

CREATE TABLE IF NOT EXISTS reservation (
  reservation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        bigint NOT NULL REFERENCES app_user(user_id) ON DELETE RESTRICT,
  seat_id        bigint NOT NULL REFERENCES seat(seat_id) ON DELETE RESTRICT,
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  time_range     tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  status         text NOT NULL DEFAULT 'reserved'
                 CHECK (status IN ('reserved', 'checked_in', 'completed', 'cancelled', 'expired')),
  source         text NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'simulation')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  cancelled_at   timestamptz,
  CHECK (ends_at > starts_at),
  CHECK (cancelled_at IS NULL OR status = 'cancelled'),
  CONSTRAINT reservation_no_seat_overlap
    EXCLUDE USING gist (seat_id WITH =, time_range WITH &&)
    WHERE (status IN ('reserved', 'checked_in')),
  CONSTRAINT reservation_no_user_overlap
    EXCLUDE USING gist (user_id WITH =, time_range WITH &&)
    WHERE (status IN ('reserved', 'checked_in'))
);

CREATE TABLE IF NOT EXISTS usage_record (
  usage_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reservation_id bigint NOT NULL UNIQUE REFERENCES reservation(reservation_id) ON DELETE RESTRICT,
  check_in_at    timestamptz NOT NULL DEFAULT now(),
  check_out_at   timestamptz,
  CHECK (check_out_at IS NULL OR check_out_at > check_in_at)
);

CREATE TABLE IF NOT EXISTS maintenance_order (
  order_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seat_id     bigint NOT NULL REFERENCES seat(seat_id) ON DELETE RESTRICT,
  reporter_id bigint NOT NULL REFERENCES app_user(user_id) ON DELETE RESTRICT,
  title       text NOT NULL,
  description text NOT NULL,
  priority    text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK (resolved_at IS NULL OR status IN ('resolved', 'closed'))
);

-- 空间辅助结构：属于馆内路网，不计入 8 个核心业务实体。
CREATE TABLE IF NOT EXISTS nav_node (
  node_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  floor_id   bigint NOT NULL REFERENCES floor(floor_id) ON DELETE CASCADE,
  name       text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('entrance', 'corridor', 'elevator', 'stairs', 'service')),
  position   geometry(Point) NOT NULL,
  accessible boolean NOT NULL DEFAULT true,
  UNIQUE (floor_id, name)
);

CREATE TABLE IF NOT EXISTS nav_edge (
  edge_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_node_id bigint NOT NULL REFERENCES nav_node(node_id) ON DELETE CASCADE,
  to_node_id   bigint NOT NULL REFERENCES nav_node(node_id) ON DELETE CASCADE,
  path         geometry(LineString) NOT NULL,
  edge_type    text NOT NULL DEFAULT 'walk' CHECK (edge_type IN ('walk', 'accessible')),
  accessible   boolean NOT NULL DEFAULT true,
  CHECK (from_node_id <> to_node_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS nav_edge_undirected_uq
  ON nav_edge (LEAST(from_node_id, to_node_id), GREATEST(from_node_id, to_node_id));
CREATE INDEX IF NOT EXISTS floor_outline_gix ON floor USING gist (outline);
CREATE INDEX IF NOT EXISTS zone_boundary_gix ON zone USING gist (boundary);
CREATE INDEX IF NOT EXISTS seat_position_gix ON seat USING gist (position);
CREATE INDEX IF NOT EXISTS seat_zone_status_ix ON seat (zone_id, status);
CREATE INDEX IF NOT EXISTS nav_node_position_gix ON nav_node USING gist (position);
CREATE INDEX IF NOT EXISTS nav_edge_to_ix ON nav_edge (to_node_id);
CREATE INDEX IF NOT EXISTS reservation_user_history_ix ON reservation (user_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS reservation_active_time_ix ON reservation (starts_at, ends_at)
  WHERE status IN ('reserved', 'checked_in');
CREATE INDEX IF NOT EXISTS maintenance_active_seat_ix ON maintenance_order (seat_id, status)
  WHERE status IN ('open', 'in_progress');

COMMENT ON COLUMN reservation.time_range IS '半开区间 [starts_at, ends_at)：前一条签退时刻可被后一条直接接续预约。';
COMMENT ON COLUMN seat.position IS '楼层局部平面坐标，单位为米，SRID=0；不将室内米制坐标误作经纬度。';
COMMENT ON TABLE nav_node IS '室内导航辅助节点，不属于课程统计口径中的业务实体。';
COMMENT ON TABLE nav_edge IS '同一楼层内的无向通行边，由 Dijkstra 服务计算最短路径。';
