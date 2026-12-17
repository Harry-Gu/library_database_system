-- 06  路网完整性与几何避障
-- 室内几何均为 SRID 0 的局部米制坐标。先建立桌组视图，再依次定义桌心、到达点和通行性判定。

-- 写入路网边前校验端点存在且同层。跨层换乘由导航服务在电梯或楼梯节点拼接。
CREATE OR REPLACE FUNCTION fn_nav_edge_same_floor()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a_floor bigint; b_floor bigint;
BEGIN
  SELECT floor_id INTO a_floor FROM nav_node WHERE node_id = NEW.from_node_id;
  SELECT floor_id INTO b_floor FROM nav_node WHERE node_id = NEW.to_node_id;
  IF a_floor IS NULL OR b_floor IS NULL OR a_floor <> b_floor THEN
    RAISE EXCEPTION '导航边两端必须位于同一楼层；跨楼层由电梯/楼梯节点衔接';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nav_edge_same_floor ON nav_edge;
CREATE TRIGGER trg_nav_edge_same_floor
BEFORE INSERT OR UPDATE ON nav_edge FOR EACH ROW EXECUTE FUNCTION fn_nav_edge_same_floor();

-- 按楼层、区域、编号前缀和桌号分组。包围盒外扩量以米为单位，与场景中座椅占地对应。
-- 桌组几何：座位编号末尾数字每 4 座为一桌，据此聚合出桌心与占地包围盒。
-- 导航避障、座位可达点与三维场景家具都复用这一口径，保证「数据库里的桌」与「场景里的桌」一致。
CREATE OR REPLACE VIEW v_table_box AS
SELECT z.floor_id,
       s.zone_id,
       regexp_replace(s.seat_code, '[0-9]+$', '') AS seat_prefix,
       CASE WHEN s.seat_code ~ '[0-9]+$'
            THEN ((substring(s.seat_code from '[0-9]+$'))::int - 1) / 4 END AS table_no,
       count(*)::int AS seat_count,
       ST_Centroid(ST_Collect(s.position)) AS center,
       -- 座椅中心距桌心 1.20m，椅背再外伸约 0.40m，外扩 0.45m 得到桌组占地。
       ST_Expand(ST_Envelope(ST_Collect(s.position)), 0.45) AS box
FROM seat s
JOIN zone z ON z.zone_id = s.zone_id
GROUP BY z.floor_id, s.zone_id,
         regexp_replace(s.seat_code, '[0-9]+$', ''),
         CASE WHEN s.seat_code ~ '[0-9]+$'
              THEN ((substring(s.seat_code from '[0-9]+$'))::int - 1) / 4 END;

COMMENT ON VIEW v_table_box IS '桌组几何：桌心 center 与占地包围盒 box（局部米制坐标）。';

-- 按与视图相同的分组键查桌心。IS NOT DISTINCT FROM 允许两个空桌号匹配。
-- 座位所属桌组的桌心；缺少匹配组时返回 NULL，单座组的桌心就是其自身。
CREATE OR REPLACE FUNCTION seat_table_center(p_seat_id bigint)
RETURNS geometry(Point) LANGUAGE sql STABLE AS $$
  SELECT t.center
  FROM seat s
  JOIN v_table_box t
    ON t.zone_id = s.zone_id
   AND t.seat_prefix = regexp_replace(s.seat_code, '[0-9]+$', '')
   AND t.table_no IS NOT DISTINCT FROM
       (CASE WHEN s.seat_code ~ '[0-9]+$' THEN ((substring(s.seat_code from '[0-9]+$'))::int - 1) / 4 END)
  WHERE s.seat_id = p_seat_id;
$$;

-- 将桌心到椅子的方向向量归一化再平移；长度下限避免单座组的零距离除法。
-- 座位可达点：由桌心指向座椅外侧 p_offset 米，落在椅背后的通行空间，导航末段在此收尾。
-- 零散座位没有桌心时退化为座位本身。
CREATE OR REPLACE FUNCTION seat_approach_point(p_seat_id bigint, p_offset double precision DEFAULT 0.70)
RETURNS geometry(Point) LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
           ST_Translate(s.position,
                        (ST_X(s.position) - ST_X(c.center)) / d.len * p_offset,
                        (ST_Y(s.position) - ST_Y(c.center)) / d.len * p_offset),
           s.position)
  FROM seat s
  CROSS JOIN LATERAL (SELECT seat_table_center(s.seat_id) AS center) c
  CROSS JOIN LATERAL (
    SELECT GREATEST(1e-6, sqrt(power(ST_X(s.position) - ST_X(c.center), 2)
                              + power(ST_Y(s.position) - ST_Y(c.center), 2))) AS len
  ) d
  WHERE s.seat_id = p_seat_id;
$$;

COMMENT ON FUNCTION seat_approach_point(bigint, double precision) IS
  '座位可达点：桌心→座椅方向外推 p_offset 米；导航末段由走廊节点先到该点再到座位。';

-- 仅检查指定楼层。ST_Intersects 包含边界接触，线段擦到桌组或天井也会被拒绝。
-- 通行线段是否不穿越任何桌组与天井洞口。路网建边与导航末段共用同一判定。
CREATE OR REPLACE FUNCTION nav_segment_clear(p_floor_id bigint, p_a geometry, p_b geometry)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (
           SELECT 1 FROM v_table_box t
           WHERE t.floor_id = p_floor_id AND ST_Intersects(ST_MakeLine(p_a, p_b), t.box)
         )
     AND NOT EXISTS (
           SELECT 1 FROM floor f
           WHERE f.floor_id = p_floor_id AND f.atrium IS NOT NULL
             AND ST_Intersects(ST_MakeLine(p_a, p_b), f.atrium)
         );
$$;

COMMENT ON FUNCTION nav_segment_clear(bigint, geometry, geometry) IS
  '线段通行性判定：不与任何桌组包围盒、天井洞口相交。';
