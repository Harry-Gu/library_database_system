-- 04  座位查询与推荐
-- 依赖 reservations 中的 booking_time_error。公共可约性只考虑座位和时段，个人冲突由提交时的约束检查。

-- 楼层为 NULL 时查全馆。重叠判定使用半开区间 [开始,结束)，相邻时段互不冲突。
-- 展示优先级为运营限制、使用中、已预约、时段不合规、可预约。保留不可约座位供地图展示。
CREATE OR REPLACE FUNCTION get_floor_seats(
  p_floor_id bigint, p_starts_at timestamptz, p_ends_at timestamptz
) RETURNS TABLE(
  seat_id bigint, seat_code text, zone_id bigint, zone_name text,
  zone_type text, x double precision, y double precision,
  has_power boolean, near_window boolean, has_lamp boolean, accessible boolean,
  operational_status text, booking_status text, display_status text
) LANGUAGE sql STABLE AS $$
  SELECT s.seat_id, s.seat_code, z.zone_id, z.name, z.zone_type,
         ST_X(s.position), ST_Y(s.position),
         s.has_power, s.near_window, s.has_lamp, s.accessible, s.status,
         r.status,
         CASE WHEN s.status <> 'available' THEN s.status
              WHEN r.status = 'checked_in' THEN 'occupied'
              WHEN r.status = 'reserved' THEN 'reserved'
              WHEN booking_time_error(z.zone_id, p_starts_at, p_ends_at) IS NOT NULL THEN 'unbookable'
              ELSE 'available' END
  FROM seat s JOIN zone z ON z.zone_id = s.zone_id
  -- 查询可能跨越多条相邻预约。每个座位只返回一行，使用中优先。
  LEFT JOIN LATERAL (
    SELECT b.status FROM reservation b WHERE b.seat_id = s.seat_id
      AND b.status IN ('reserved','checked_in')
      AND b.time_range && tstzrange(p_starts_at, p_ends_at, '[)')
    ORDER BY (b.status = 'checked_in') DESC LIMIT 1
  ) r ON true
  WHERE p_floor_id IS NULL OR z.floor_id = p_floor_id
  ORDER BY s.seat_code;
$$;

-- 从区域左连接座位，以保留零座位区域。运营容量独立于查询时间。
-- 区域容量视图：座位总数与可运营座位数（停用/维护座位不计入可约容量）。
CREATE OR REPLACE VIEW v_zone_capacity AS
SELECT z.zone_id, z.floor_id,
       count(s.seat_id)::int AS total_seats,
       count(s.seat_id) FILTER (WHERE s.status = 'available')::int AS operational_seats
FROM zone z LEFT JOIN seat s ON s.zone_id = z.zone_id
GROUP BY z.zone_id, z.floor_id;

-- 仅统计运营中的已预订座位。闭馆或超时长的空座也不能预约，故余量不能简单用运营容量减预订数。
-- 区域实时余量：任意时段内，每个区域被有效预约占用的可运营座位数与剩余空座。
CREATE OR REPLACE FUNCTION get_zone_availability(p_starts_at timestamptz, p_ends_at timestamptz)
RETURNS TABLE(
  zone_id bigint, floor_id bigint, total_seats integer,
  operational_seats integer, booked_seats integer, free_seats integer
) LANGUAGE sql STABLE AS $$
  SELECT z.zone_id, z.floor_id, c.total_seats, c.operational_seats,
         count(q.seat_id) FILTER (WHERE q.operational_status = 'available' AND q.booking_status IS NOT NULL)::int,
         count(q.seat_id) FILTER (WHERE q.display_status = 'available')::int
  FROM zone z JOIN v_zone_capacity c USING (zone_id)
  LEFT JOIN get_floor_seats(NULL, p_starts_at, p_ends_at) q USING (zone_id)
  GROUP BY z.zone_id, z.floor_id, c.total_seats, c.operational_seats
  ORDER BY z.zone_id;
$$;

-- 先对完整区域做窗口统计，再过滤个人偏好，避免无障碍筛选改变区域分母。
-- 返回数限制在 1 至 5 个，余量比例相同时按楼层和座位编号排序。
-- 智能推荐：按读者偏好匹配度与区域空闲率推荐座位。
-- 无障碍为硬约束；电源、靠窗、台灯、静音为计分偏好；同分优先余量更充裕的区域。
CREATE OR REPLACE FUNCTION recommend_seats(
  p_starts_at timestamptz, p_ends_at timestamptz,
  p_has_power boolean DEFAULT false, p_near_window boolean DEFAULT false,
  p_has_lamp boolean DEFAULT false, p_accessible boolean DEFAULT false,
  p_prefer_quiet boolean DEFAULT false, p_limit integer DEFAULT 3
) RETURNS TABLE(
  seat_id bigint, seat_code text, zone_id bigint, zone_name text, zone_type text,
  floor_id bigint, floor_name text, level_no integer,
  x double precision, y double precision,
  has_power boolean, near_window boolean, has_lamp boolean, accessible boolean,
  matched_preferences integer, zone_free integer, zone_total integer
) LANGUAGE sql STABLE AS $$
  WITH candidates AS (
    SELECT s.*, f.floor_id, f.name AS floor_name, f.level_no,
           ((p_has_power AND s.has_power)::int + (p_near_window AND s.near_window)::int
            + (p_has_lamp AND s.has_lamp)::int + (p_prefer_quiet AND z.is_quiet)::int) AS matched,
           (count(*) FILTER (WHERE s.display_status = 'available') OVER w)::int AS free_seats,
           (count(*) OVER w)::int AS total_seats
    FROM get_floor_seats(NULL, p_starts_at, p_ends_at) s
    JOIN zone z ON z.zone_id = s.zone_id JOIN floor f ON f.floor_id = z.floor_id
    WINDOW w AS (PARTITION BY s.zone_id)
  )
  SELECT c.seat_id, c.seat_code, c.zone_id, c.zone_name, c.zone_type,
         c.floor_id, c.floor_name, c.level_no, c.x, c.y,
         c.has_power, c.near_window, c.has_lamp, c.accessible,
         c.matched, c.free_seats, c.total_seats
  FROM candidates c
  WHERE c.display_status = 'available' AND (NOT p_accessible OR c.accessible)
  ORDER BY c.matched DESC, c.free_seats::numeric / c.total_seats DESC,
           c.level_no, c.seat_code
  LIMIT GREATEST(1, LEAST(p_limit, 5));
$$;
