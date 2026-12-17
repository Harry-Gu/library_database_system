-- 可重复演示所需的初始数据；仅由初始化程序在空库中执行一次。
-- 建筑模型：异构三层，外墙轮廓 26m × 16m。
--   1F 实心大自习室：4 列 × 3 行共 12 桌（数字检索区 1 列 12 座 + 自习大厅 3 列 36 座）。
--   2F/3F 环绕中央天井（x 9–17，y 6–10，8m × 4m）的环形楼层，2F 8 桌 32 座、3F 5 桌 20 座。
--   三层共用同一套「走廊格网」：x ∈ {1.0, 7.6, 12.2, 17.6, 22.6}，y ∈ {1.0, 5.7, 8.0, 10.3, 15.0}；
--   桌组整体落在格网之间的空档里，东侧核心筒布置电梯井（东北）与折返楼梯（东南）。
--   路网建边时由 nav_segment_clear() 自动剔除穿越桌组或天井的线段，无需人工维护避障。
INSERT INTO library(name, address, location, open_time, close_time)
VALUES ('沙河图书馆', '北京市昌平区沙河高教园区', ST_GeographyFromText('POINT(116.280 40.157)'), '08:00', '22:00');

-- 楼层开放时间：1F 两个字段均为 NULL，继承馆级 08:00–22:00；
-- 2F 静音层 21:30 提前闭馆；3F 协作层 09:00 才开放，用于演示三级继承与覆盖。
INSERT INTO floor(library_id, level_no, name, height_m, outline, atrium, open_time, close_time, description) VALUES
(1, 1, '一层 · 自习大厅', 4.20,
 ST_GeomFromText('POLYGON((0 0,26 0,26 16,0 16,0 0))'), NULL, NULL, NULL,
 '实心大开间：西侧为数字检索区，东侧为长桌自习大厅，中央 2.4 米宽主通道贯穿东西。'),
(1, 2, '二层 · 静音研习', 3.60,
 ST_GeomFromText('POLYGON((0 0,26 0,26 16,0 16,0 0))'),
 ST_GeomFromText('POLYGON((9 6,17 6,17 10,9 10,9 6))'), '08:00', '21:30',
 '环绕天井的静音楼层：西侧隔板卡座、北侧临窗长桌，东南角为折返楼梯与藏书阅览。'),
(1, 3, '三层 · 协作创新', 3.60,
 ST_GeomFromText('POLYGON((0 0,26 0,26 16,0 16,0 0))'),
 ST_GeomFromText('POLYGON((9 6,17 6,17 10,9 10,9 6))'), '09:00', '21:00',
 '围绕天井的小组协作与数字实验空间，北侧设讨论白板，允许轻声交流。');

-- 区域建模体现功能差异：检索终端、大厅长桌、静音卡座、藏书阅览、协作圆桌、数字工作站。
-- 2F/3F 的区域边界为绕天井的 L 形多边形，两个区域拼起来正好是「楼层轮廓 − 天井」。
INSERT INTO zone(floor_id, name, zone_type, boundary, max_booking_minutes, is_quiet, description)
SELECT f.floor_id, z.name, z.zone_type, ST_GeomFromText(z.wkt), z.max_minutes, z.is_quiet, z.description
FROM floor f
JOIN (VALUES
  (1, 1, '数字检索区', 'digital', 'POLYGON((0 0,6.6 0,6.6 16,0 16,0 0))', 120, false,
   '紧邻主入口的检索终端区，配备显示器，用于馆藏查询与短时上机。'),
  (1, 2, '自习大厅', 'general', 'POLYGON((6.6 0,26 0,26 16,6.6 16,6.6 0))', 240, false,
   '三层通高的长桌自习大厅，桌面宽敞、电源充足，适合长时间自习。'),
  (2, 3, '静音研习区', 'quiet', 'POLYGON((0 0,9 0,9 10,17 10,17 16,0 16,0 0))', 240, true,
   '带隔板卡座与台灯，环绕天井西侧与北侧，全程保持安静。'),
  (2, 4, '藏书阅览区', 'general', 'POLYGON((9 0,26 0,26 16,17 16,17 6,9 6,9 0))', 240, true,
   '南墙书架环绕的阅览空间，临窗采光，与静音区同层管理。'),
  (3, 5, '小组协作区', 'collaboration', 'POLYGON((0 0,9 0,9 10,17 10,17 16,0 16,0 0))', 180, false,
   '圆桌围合讨论，北侧配白板，允许轻声交流，适合 2–4 人小组。'),
  (3, 6, '数字实验区', 'digital', 'POLYGON((9 0,26 0,26 16,17 16,17 6,9 6,9 0))', 240, false,
   '多媒体工作站与显示器，支持数字作品与实验课程。')
) AS z(level_no, ord, name, zone_type, wkt, max_minutes, is_quiet, description)
  ON f.level_no = z.level_no
ORDER BY z.ord;

INSERT INTO app_user(account, display_name, password_hash, role) VALUES
('reader', '林同学', crypt('demo123', gen_salt('bf')), 'reader'),
('admin', '馆员周老师', crypt('admin123', gen_salt('bf')), 'admin');

INSERT INTO app_user(account, display_name, password_hash, role)
SELECT 'sim' || lpad(gs::text, 3, '0'), '模拟读者 ' || lpad(gs::text, 3, '0'),
       crypt('demo123', gen_salt('bf')), 'reader'
FROM generate_series(1, 60) AS gs;

-- 座位：每桌 4 椅，桌型由区域类型决定（长桌 / 卡座 / 圆桌 / 工作站）。
-- 桌组中心严格落在走廊格网的空档中央：x ∈ {4.4, 9.9, 14.5, 19.7}，y ∈ {3.4, 8.0, 12.6}，
-- 2F/3F 北侧临窗带另设 x ∈ {10.0, 14.4}。全馆合计 25 桌 100 座。
WITH table_spec(level_no, zone_name, prefix, table_no, cx, cy) AS (VALUES
  (1, '数字检索区', 'B', 0, 4.4, 3.4), (1, '数字检索区', 'B', 1, 4.4, 8.0), (1, '数字检索区', 'B', 2, 4.4, 12.6),
  (1, '自习大厅', 'A', 0, 9.9, 3.4), (1, '自习大厅', 'A', 1, 9.9, 8.0), (1, '自习大厅', 'A', 2, 9.9, 12.6),
  (1, '自习大厅', 'A', 3, 14.5, 3.4), (1, '自习大厅', 'A', 4, 14.5, 8.0), (1, '自习大厅', 'A', 5, 14.5, 12.6),
  (1, '自习大厅', 'A', 6, 19.7, 3.4), (1, '自习大厅', 'A', 7, 19.7, 8.0), (1, '自习大厅', 'A', 8, 19.7, 12.6),
  (2, '静音研习区', 'A', 0, 4.4, 3.4), (2, '静音研习区', 'A', 1, 4.4, 8.0), (2, '静音研习区', 'A', 2, 4.4, 12.6),
  (2, '静音研习区', 'A', 3, 10.0, 12.6), (2, '静音研习区', 'A', 4, 14.4, 12.6),
  (2, '藏书阅览区', 'B', 0, 19.7, 3.4), (2, '藏书阅览区', 'B', 1, 19.7, 8.0), (2, '藏书阅览区', 'B', 2, 19.7, 12.6),
  (3, '小组协作区', 'A', 0, 4.4, 3.4), (3, '小组协作区', 'A', 1, 4.4, 8.0), (3, '小组协作区', 'A', 2, 4.4, 12.6),
  (3, '数字实验区', 'B', 0, 19.7, 3.4), (3, '数字实验区', 'B', 1, 19.7, 8.0)
), chair_grid AS (
  SELECT ts.*, z.zone_id, z.zone_type, c.chair_no,
         ts.cx + CASE c.chair_no WHEN 0 THEN -1.2 WHEN 1 THEN 1.2 ELSE 0 END AS x,
         ts.cy + CASE c.chair_no WHEN 2 THEN -1.2 WHEN 3 THEN 1.2 ELSE 0 END AS y
  FROM table_spec ts
  JOIN floor f ON f.level_no = ts.level_no
  JOIN zone z ON z.floor_id = f.floor_id AND z.name = ts.zone_name
  CROSS JOIN generate_series(0, 3) AS c(chair_no)
), numbered AS (
  SELECT cg.*, row_number() OVER (PARTITION BY zone_id ORDER BY table_no, chair_no) AS seat_no
  FROM chair_grid cg
)
INSERT INTO seat(zone_id, seat_code, position, has_power, near_window, has_lamp, accessible)
SELECT zone_id,
       level_no || 'F-' || prefix || lpad(seat_no::text, 2, '0'),
       ST_GeomFromText('POINT(' || x || ' ' || y || ')'),
       zone_type = 'digital' OR seat_no % 3 <> 0,
       x < 4.0 OR x > 20.4 OR y < 3.0 OR y > 13.0,
       zone_type = 'quiet' OR seat_no % 2 = 0,
       seat_no % 16 = 1
FROM numbered
ORDER BY level_no, zone_id, seat_no;

-- 室内路网。走廊格网在三层完全一致：东西向走道 y ∈ {1.0, 5.7, 8.0, 10.3, 15.0}，
-- 南北向走道 x ∈ {1.0, 7.6, 12.2, 17.6, 22.6}，桌组全部夹在走道之间。
-- 落在天井洞口内的格点直接跳过；东侧核心筒提供电梯厅（东北）与楼梯间（东南）两个跨层连接点。
INSERT INTO nav_node(floor_id, name, kind, position, accessible)
SELECT f.floor_id, '通道-' || xs.ix || '-' || ys.iy, 'corridor',
       ST_GeomFromText('POINT(' || xs.x || ' ' || ys.y || ')'), true
FROM floor f
CROSS JOIN (VALUES (0, 1.0), (1, 7.6), (2, 12.2), (3, 17.6), (4, 22.6)) AS xs(ix, x)
CROSS JOIN (VALUES (0, 1.0), (1, 5.7), (2, 8.0), (3, 10.3), (4, 15.0)) AS ys(iy, y)
WHERE f.atrium IS NULL
   OR NOT ST_Intersects(ST_GeomFromText('POINT(' || xs.x || ' ' || ys.y || ')'), ST_Buffer(f.atrium, 0.25));

INSERT INTO nav_node(floor_id, name, kind, position, accessible)
SELECT f.floor_id, n.name, n.kind, ST_GeomFromText('POINT(' || n.x || ' ' || n.y || ')'), n.accessible
FROM floor f CROSS JOIN (VALUES
  ('服务台', 'service', 24.4, 8.0, true),
  ('电梯厅', 'elevator', 24.8, 13.3, true),
  ('楼梯间', 'stairs', 24.8, 4.7, false)
) AS n(name, kind, x, y, accessible);

INSERT INTO nav_node(floor_id, name, kind, position, accessible)
SELECT f.floor_id, '主入口', 'entrance', ST_GeomFromText('POINT(0.4 8.0)'), true
FROM floor f WHERE f.level_no = 1;

-- 格网邻接边：只连「相邻格点」，并由 nav_segment_clear() 剔除穿越桌组或天井的线段。
WITH xs(ix, x) AS (VALUES (0, 1.0), (1, 7.6), (2, 12.2), (3, 17.6), (4, 22.6)),
     ys(iy, y) AS (VALUES (0, 1.0), (1, 5.7), (2, 8.0), (3, 10.3), (4, 15.0)),
     grid AS (SELECT xs.ix, ys.iy FROM xs CROSS JOIN ys),
     pairs AS (
       SELECT g1.ix AS ax, g1.iy AS ay, g2.ix AS bx, g2.iy AS by
       FROM grid g1 JOIN grid g2
         ON (g1.ix = g2.ix AND abs(g1.iy - g2.iy) = 1)
         OR (g1.iy = g2.iy AND abs(g1.ix - g2.ix) = 1)
       WHERE (g1.ix, g1.iy) < (g2.ix, g2.iy)
     )
INSERT INTO nav_edge(from_node_id, to_node_id, path, edge_type, accessible)
SELECT a.node_id, b.node_id, ST_MakeLine(a.position, b.position), 'accessible', true
FROM pairs p
JOIN floor f ON true
JOIN nav_node a ON a.floor_id = f.floor_id AND a.kind = 'corridor' AND a.name = '通道-' || p.ax || '-' || p.ay
JOIN nav_node b ON b.floor_id = f.floor_id AND b.kind = 'corridor' AND b.name = '通道-' || p.bx || '-' || p.by
WHERE nav_segment_clear(f.floor_id, a.position, b.position);

-- 功能点接入走廊：服务台、电梯厅、楼梯间三层对齐，主入口仅一层。
WITH wanted(corridor, target) AS (VALUES
  ('通道-4-2', '服务台'),
  ('通道-4-4', '电梯厅'),
  ('通道-4-1', '楼梯间'),
  ('通道-0-2', '主入口')
)
INSERT INTO nav_edge(from_node_id, to_node_id, path, edge_type, accessible)
SELECT a.node_id, b.node_id, ST_MakeLine(a.position, b.position),
       CASE WHEN a.accessible AND b.accessible THEN 'accessible' ELSE 'walk' END,
       a.accessible AND b.accessible
FROM floor f
JOIN wanted w ON true
JOIN nav_node a ON a.floor_id = f.floor_id AND a.name = w.corridor
JOIN nav_node b ON b.floor_id = f.floor_id AND b.name = w.target
WHERE nav_segment_clear(f.floor_id, a.position, b.position);

-- 14 天历史使用数据：统一走存储函数，确保预约、签到、签退状态一致。
-- 少量落在楼层独立开放时间之外的组合会被真实业务规则拒绝，按跳过处理。
DO $$
DECLARE
  i integer; v_start timestamptz; v_end timestamptz;
  v_reservation reservation; v_day date; v_seat_count integer;
BEGIN
  SELECT count(*) INTO v_seat_count FROM seat;
  FOR i IN 1..84 LOOP
    v_day := (now() AT TIME ZONE 'Asia/Shanghai')::date - ((i % 14) + 1);
    v_start := (v_day::timestamp + time '08:00' + ((i % 10) * interval '1 hour')) AT TIME ZONE 'Asia/Shanghai';
    v_end := v_start + (60 + (i % 4) * 30) * interval '1 minute';
    BEGIN
      v_reservation := create_reservation(3 + (i % 60), 1 + ((i * 7) % v_seat_count), v_start, v_end, 'simulation');
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;  -- 例如三层 09:00 前未开放：约束生效，跳过该组合。
    END;
    IF i % 11 = 0 THEN
      PERFORM cancel_reservation(v_reservation.reservation_id, v_reservation.user_id, v_start - interval '30 minutes');
    ELSE
      PERFORM check_in_reservation(v_reservation.reservation_id, v_reservation.user_id, v_start + interval '5 minutes');
      PERFORM check_out_reservation(v_reservation.reservation_id, v_reservation.user_id, v_end - interval '10 minutes');
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE
  v_day date := (now() AT TIME ZONE 'Asia/Shanghai')::date + 1;
  v_start timestamptz; i integer;
BEGIN
  v_start := (v_day::timestamp + time '09:00') AT TIME ZONE 'Asia/Shanghai';
  PERFORM create_reservation(1, 35, v_start, v_start + interval '2 hours', 'user');
  FOR i IN 1..14 LOOP
    PERFORM create_reservation(3 + i, 34 + ((i * 2) % 32), v_start + (i % 3) * interval '30 minutes',
      v_start + (i % 3) * interval '30 minutes' + (90 + (i % 2) * 30) * interval '1 minute', 'simulation');
  END LOOP;
END;
$$;

SELECT create_maintenance_order(12, 2, '阅读灯不亮', '靠窗座位台灯无法点亮，需要检查线路。', 'medium');
SELECT create_maintenance_order(59, 2, '座椅气压杆松动', '座椅高度无法固定，暂停开放。', 'high');
