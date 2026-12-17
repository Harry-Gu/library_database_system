-- 席境：课堂演示查询
-- 前置：已执行 01_schema.sql、02_functions.sql、03_seed.sql。
-- 本文件中的查询均为原生 SQL；时间示例可替换为实际演示时段。

-- 1. 多楼层归属链：馆舍 → 楼层 → 区域 → 座位。
SELECT l.name AS library_name, f.level_no, f.name AS floor_name,
       z.name AS zone_name, z.zone_type, count(s.seat_id) AS seat_count
FROM library l
JOIN floor f ON f.library_id = l.library_id
JOIN zone z ON z.floor_id = f.floor_id
LEFT JOIN seat s ON s.zone_id = z.zone_id
GROUP BY l.name, f.level_no, f.name, z.name, z.zone_type
ORDER BY f.level_no, z.zone_id;

-- 2. 多条件空座检索：时段、区域、设施与运营状态同时生效。
WITH params AS (
  SELECT 2::bigint AS floor_id,
         timestamptz '2026-11-24 13:00:00+08' AS starts_at,
         timestamptz '2026-11-24 15:00:00+08' AS ends_at,
         true::boolean AS need_power,
         false::boolean AS need_accessible
)
SELECT q.seat_id, q.seat_code, q.zone_name, q.x, q.y,
       q.has_power, q.near_window, q.has_lamp, q.accessible, q.display_status
FROM params p
CROSS JOIN LATERAL (
  SELECT * FROM get_floor_seats(p.floor_id, p.starts_at, p.ends_at)
) q
WHERE q.operational_status = 'available'
  AND q.display_status = 'available'
  AND (NOT p.need_power OR q.has_power)
  AND (NOT p.need_accessible OR q.accessible)
ORDER BY q.seat_code;

-- 3. 预约明细连接查询：使用记录通过 reservation_id 一对一关联。
SELECT reservation_id, display_name, seat_code, floor_name, zone_name,
       starts_at, ends_at, status, check_in_at, check_out_at
FROM v_reservation_detail
ORDER BY starts_at DESC
LIMIT 20;

-- 4. 按楼层和日期统计预约、完成、取消及平均实际使用时长。
SELECT floor_name, usage_date, reservation_count, completed_count,
       cancelled_count, avg_use_minutes
FROM v_floor_daily_stats
ORDER BY usage_date DESC, floor_name;

-- 5. PostGIS KNN：为目标座位寻找同层最近通道节点。
SELECT s.seat_code, n.node_id, n.name,
       round(ST_Distance(n.position, s.position)::numeric, 3) AS distance_m
FROM seat s
JOIN zone z ON z.zone_id = s.zone_id
JOIN nav_node n ON n.floor_id = z.floor_id AND n.kind = 'corridor'
WHERE s.seat_code = '2F-A03'
ORDER BY n.position <-> s.position
LIMIT 1;

-- 6. 路网边及真实长度；长度单位为楼层局部坐标系中的米。
SELECT e.edge_id, a.name AS from_node, b.name AS to_node,
       round(ST_Length(e.path)::numeric, 3) AS length_m,
       e.edge_type, e.accessible
FROM nav_edge e
JOIN nav_node a ON a.node_id = e.from_node_id
JOIN nav_node b ON b.node_id = e.to_node_id
ORDER BY e.edge_id;

-- 7. 插入 / 修改 / 删除演示模板。
-- 创建、取消均调用业务函数，不绕开约束直接写入有效预约。
-- BEGIN;
-- SELECT create_reservation(1, 35, timestamptz '2026-11-24 16:00:00+08',
--                           timestamptz '2026-11-24 18:00:00+08', 'user');
-- SELECT cancel_reservation(<reservation_id>, 1, now());
-- UPDATE zone SET max_booking_minutes = 180, is_quiet = true WHERE zone_id = 3;
-- DELETE FROM reservation
-- WHERE reservation_id = <reservation_id> AND status = 'cancelled';
-- ROLLBACK;  -- 课堂演示可回滚；确认提交时改为 COMMIT。

-- 8. 维护过程：工单状态与座位运营状态由触发器联动。
-- CALL update_maintenance_status(<order_id>, 'in_progress', now());
-- CALL update_maintenance_status(<order_id>, 'resolved', now());

-- 9. 区域实时余量：任意时段各区域的总座位、被占用与剩余空座。
SELECT z.zone_id, f.level_no, z.name AS zone_name, a.total_seats, a.booked_seats, a.free_seats
FROM get_zone_availability(now(), now() + interval '2 hours') a
JOIN zone z ON z.zone_id = a.zone_id
JOIN floor f ON f.floor_id = z.floor_id
ORDER BY f.level_no, z.zone_id;

-- 10. 智能推荐：需要电源、偏好静音，按偏好匹配度与区域空闲率排序。
SELECT seat_code, floor_name, zone_name, matched_preferences, zone_free, zone_total
FROM recommend_seats(now() + interval '1 day', now() + interval '1 day 2 hours',
                     true, false, false, false, true, 3);

-- 11. 三级开放时间继承：effective_* 为实际生效时间；open_time 为 NULL 表示继承馆级。
SELECT f.level_no, f.name, f.open_time, f.close_time,
       COALESCE(f.open_time, l.open_time) AS effective_open,
       COALESCE(f.close_time, l.close_time) AS effective_close,
       CASE WHEN f.open_time IS NULL THEN '继承馆级' ELSE '楼层覆盖' END AS source
FROM floor f JOIN library l ON l.library_id = f.library_id
ORDER BY f.level_no;
