-- 席境：原生 SQL 验收测试
-- 前置：已依次执行 01_schema.sql、02_functions.sql、03_seed.sql。
-- 整个测试在事务中执行，结尾 ROLLBACK，不污染种子数据。
-- psql 请通过命令行参数 -v ON_ERROR_STOP=1 启用遇错即停。
BEGIN;

DO $acceptance$
DECLARE
  v_start timestamptz;
  v_end timestamptz;
  v_reservation_id bigint;
  v_crud_id bigint;
  v_rejected boolean;
  v_status text;
  v_check_out timestamptz;
  v_distance double precision;
  v_deleted bigint;
  v_total integer;
  v_free integer;
  v_3f_seat bigint;
  v_tomorrow date;
  v_open time;
  v_close time;
  v_recommend_count integer;
  v_expected_total integer;
  v_blocked_seats integer;
  v_blocked_edges integer;
BEGIN
  SELECT starts_at, ends_at INTO v_start, v_end
  FROM reservation WHERE user_id = 1 ORDER BY starts_at DESC LIMIT 1;
  IF v_start IS NULL OR v_end IS NULL THEN
    RAISE EXCEPTION 'FAIL：缺少演示预约，请先执行 03_seed.sql';
  END IF;

  -- 1. 同座位有效预约重叠必须由 GiST 排除约束拒绝。
  v_rejected := false;
  BEGIN
    PERFORM create_reservation(3, 35, v_start, v_end, 'simulation');
  EXCEPTION WHEN exclusion_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'FAIL：重叠预约未被拒绝'; END IF;
  RAISE NOTICE 'PASS 1：重叠预约返回 exclusion_violation / SQLSTATE 23P01';

  -- 2. [start,end) 半开区间允许相邻接续。
  SELECT (create_reservation(3, 35, v_end, v_end + interval '1 hour', 'simulation')).reservation_id
  INTO v_reservation_id;
  IF v_reservation_id IS NULL THEN RAISE EXCEPTION 'FAIL：相邻预约创建失败'; END IF;
  RAISE NOTICE 'PASS 2：相邻时段接续成功，reservation_id=%', v_reservation_id;

  -- 3. 签到与签退同步维护预约和使用记录。
  PERFORM check_in_reservation(v_reservation_id, 3, v_end + interval '5 minutes');
  PERFORM check_out_reservation(v_reservation_id, 3, v_end + interval '45 minutes');
  SELECT r.status, u.check_out_at INTO v_status, v_check_out
  FROM reservation r JOIN usage_record u ON u.reservation_id = r.reservation_id
  WHERE r.reservation_id = v_reservation_id;
  IF v_status <> 'completed' OR v_check_out IS NULL THEN
    RAISE EXCEPTION 'FAIL：签到签退后的状态或使用记录不一致';
  END IF;
  RAISE NOTICE 'PASS 3：签到签退与使用记录一致';

  -- 4. 终态不可回退为已预约。
  v_rejected := false;
  BEGIN
    UPDATE reservation SET status = 'reserved' WHERE reservation_id = v_reservation_id;
  EXCEPTION WHEN raise_exception THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'FAIL：非法状态回退未被拒绝'; END IF;
  RAISE NOTICE 'PASS 4：非法状态回退被触发器拒绝';

  -- 5. GiST 空间索引支持的 KNN 最近节点查询（按座位实际所在楼层）。
  SELECT ST_Distance(n.position, s.position) INTO v_distance
  FROM seat s
  JOIN zone z ON z.zone_id = s.zone_id
  JOIN nav_node n ON n.floor_id = z.floor_id AND n.kind = 'corridor'
  WHERE s.seat_id = 35
  ORDER BY n.position <-> s.position LIMIT 1;
  IF v_distance IS NULL OR v_distance <= 0 THEN
    RAISE EXCEPTION 'FAIL：PostGIS KNN 未返回有效距离';
  END IF;
  RAISE NOTICE 'PASS 5：PostGIS KNN 最近节点距离=% 米', round(v_distance::numeric, 3);

  -- 6. 新增、取消、删除形成完整 CRUD 路径。
  SELECT (create_reservation(3, 35, v_end + interval '2 hours', v_end + interval '3 hours', 'simulation')).reservation_id
  INTO v_crud_id;
  PERFORM cancel_reservation(v_crud_id, 3, v_start);
  DELETE FROM reservation WHERE reservation_id = v_crud_id AND status = 'cancelled'
  RETURNING reservation_id INTO v_deleted;
  IF v_deleted IS NULL THEN RAISE EXCEPTION 'FAIL：已取消预约删除失败'; END IF;
  RAISE NOTICE 'PASS 6：新增、取消、删除成功，reservation_id=%', v_deleted;

  -- 7. 区域实时余量：余量口径必须与座位表逐区域一致（自习大厅 36 座）。
  SELECT count(*)::int INTO v_expected_total
  FROM seat s JOIN zone z ON z.zone_id = s.zone_id WHERE z.name = '自习大厅';
  SELECT a.total_seats, a.free_seats INTO v_total, v_free
  FROM get_zone_availability(now(), now() + interval '1 hour') a
  JOIN zone z ON z.zone_id = a.zone_id
  WHERE z.name = '自习大厅';
  IF v_total IS NULL OR v_total <> v_expected_total OR v_expected_total <= 0
     OR v_free < 0 OR v_free > v_total THEN
    RAISE EXCEPTION 'FAIL：区域余量视图返回异常 total=% free=% 期望 total=%', v_total, v_free, v_expected_total;
  END IF;
  RAISE NOTICE 'PASS 7：区域实时余量正确（自习大厅 total=%，当前 free=%）', v_total, v_free;

  -- 8. 三级开放时间继承：1F 继承馆级 08:00–22:00；3F 覆盖为 09:00–21:00。
  SELECT COALESCE(f.open_time, l.open_time), COALESCE(f.close_time, l.close_time)
  INTO v_open, v_close
  FROM floor f JOIN library l ON l.library_id = f.library_id WHERE f.level_no = 1;
  IF v_open <> time '08:00' OR v_close <> time '22:00' THEN
    RAISE EXCEPTION 'FAIL：一层未正确继承馆级开放时间';
  END IF;
  SELECT min(s.seat_id) INTO v_3f_seat
  FROM seat s JOIN zone z ON z.zone_id = s.zone_id
  JOIN floor f ON f.floor_id = z.floor_id WHERE f.level_no = 3;
  v_tomorrow := (now() AT TIME ZONE 'Asia/Shanghai')::date + 1;
  v_rejected := false;
  BEGIN
    -- 三层 09:00 才开放，08:00–09:00 的预约必须被拒绝（读者 1 当日 09:00 起另有预约，半开区间相邻不冲突）。
    PERFORM create_reservation(1, v_3f_seat,
      (v_tomorrow::timestamp + time '08:00') AT TIME ZONE 'Asia/Shanghai',
      (v_tomorrow::timestamp + time '09:00') AT TIME ZONE 'Asia/Shanghai', 'user');
  EXCEPTION WHEN raise_exception THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'FAIL：三层独立开放时间未生效'; END IF;
  -- 同一时段在一层（继承馆级 08:00 开放）可以正常预约，证明拒绝来自楼层覆盖而非其他规则。
  SELECT (create_reservation(1, 1,
    (v_tomorrow::timestamp + time '08:00') AT TIME ZONE 'Asia/Shanghai',
    (v_tomorrow::timestamp + time '09:00') AT TIME ZONE 'Asia/Shanghai', 'user')).reservation_id
  INTO v_crud_id;
  IF v_crud_id IS NULL THEN RAISE EXCEPTION 'FAIL：一层继承开放时间后无法预约'; END IF;
  PERFORM cancel_reservation(v_crud_id, 1, now());
  RAISE NOTICE 'PASS 8：开放时间三级继承与楼层覆盖均生效';

  -- 9. 智能推荐：偏好电源时，推荐结果应满足偏好并附带区域余量。
  SELECT count(*) INTO v_recommend_count
  FROM recommend_seats(
    (v_tomorrow::timestamp + time '14:00') AT TIME ZONE 'Asia/Shanghai',
    (v_tomorrow::timestamp + time '16:00') AT TIME ZONE 'Asia/Shanghai',
    true, false, false, false, false, 3)
  WHERE has_power AND matched_preferences >= 1 AND zone_free >= 0 AND zone_total > 0;
  IF v_recommend_count < 1 THEN RAISE EXCEPTION 'FAIL：智能推荐未返回满足偏好的座位'; END IF;
  RAISE NOTICE 'PASS 9：智能推荐返回 % 个满足电源偏好的候选座位', v_recommend_count;

  -- 10. 导航避障：每个座位都存在一条不穿桌组、不穿天井的「走廊节点 → 可达点」末段，
  --     且路网中没有任何一条边横穿桌组或天井洞口。
  SELECT count(*)::int INTO v_blocked_seats
  FROM seat s
  JOIN zone z ON z.zone_id = s.zone_id
  CROSS JOIN LATERAL (SELECT seat_approach_point(s.seat_id) AS pt) a
  WHERE NOT EXISTS (
    SELECT 1 FROM nav_node n
    WHERE n.floor_id = z.floor_id AND n.kind = 'corridor'
      AND nav_segment_clear(z.floor_id, n.position, a.pt)
  ) OR NOT ST_Contains((SELECT f.outline FROM floor f WHERE f.floor_id = z.floor_id), a.pt);
  IF v_blocked_seats > 0 THEN
    RAISE EXCEPTION 'FAIL：% 个座位缺少不穿家具的导航末段', v_blocked_seats;
  END IF;

  SELECT count(*)::int INTO v_blocked_edges
  FROM nav_edge e
  JOIN nav_node n ON n.node_id = e.from_node_id
  WHERE NOT nav_segment_clear(n.floor_id, ST_StartPoint(e.path), ST_EndPoint(e.path));
  IF v_blocked_edges > 0 THEN
    RAISE EXCEPTION 'FAIL：% 条路网边横穿桌组或天井', v_blocked_edges;
  END IF;
  RAISE NOTICE 'PASS 10：导航避障成立（全部座位末段与全部路网边均不穿越桌组与天井）';
END;
$acceptance$;
DO $v5$
DECLARE
  t timestamptz := (((now() AT TIME ZONE 'Asia/Shanghai')::date + 5) + time '08:00') AT TIME ZONE 'Asia/Shanghai';
  h interval := interval '1 hour';
  a bigint; b bigint; c bigint; ticket bigint; rejected boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM get_zone_availability(t,t+h) WHERE floor_id=3 AND free_seats<>0)
     OR EXISTS (SELECT 1 FROM get_floor_seats(3,t,t+h) WHERE display_status='available')
     OR EXISTS (SELECT 1 FROM recommend_seats(t,t+h) WHERE floor_id=3)
     OR EXISTS (SELECT 1 FROM get_zone_availability(t,t+5*h) WHERE free_seats<>0)
     OR EXISTS (SELECT 1 FROM recommend_seats(t,t+5*h))
     OR EXISTS (SELECT 1 FROM get_floor_seats(NULL,t,t+interval '29 minutes') WHERE display_status='available')
     OR NOT EXISTS (SELECT 1 FROM get_floor_seats(3,t+h,t+2*h) WHERE display_status='available')
  THEN RAISE EXCEPTION 'FAIL 11：开放时间或时长不一致'; END IF;

  a := (create_reservation(1,35,t,t+h)).reservation_id;
  b := (create_reservation(3,35,t+h,t+2*h)).reservation_id;
  IF (SELECT count(*) FROM get_floor_seats(1,t,t+2*h) WHERE seat_id=35) <> 1
  THEN RAISE EXCEPTION 'FAIL 12：相邻预约重复计数'; END IF;

  BEGIN
    PERFORM check_in_reservation(a,1,t+interval '15 minutes');
  EXCEPTION WHEN raise_exception THEN rejected := true;
  END;
  CALL expire_reservations(t+interval '14 minutes 59 seconds');
  IF NOT rejected OR (SELECT status FROM reservation WHERE reservation_id=a) <> 'reserved'
  THEN RAISE EXCEPTION 'FAIL 13：签到截止边界有误'; END IF;
  CALL expire_reservations(t+interval '15 minutes');
  IF (SELECT status FROM reservation WHERE reservation_id=a) <> 'expired'
     OR NOT EXISTS (SELECT 1 FROM get_floor_seats(1,t,t+h) WHERE seat_id=35 AND display_status='available')
  THEN RAISE EXCEPTION 'FAIL 14：超时未释放'; END IF;

  PERFORM check_in_reservation(b,3,t+h-interval '15 minutes');
  c := (create_reservation(4,35,t+2*h,t+3*h)).reservation_id;
  ticket := (create_maintenance_order(35,2,'验收工单','测试预约联动')).order_id;
  IF (SELECT status FROM reservation WHERE reservation_id=b) <> 'checked_in'
     OR (SELECT status FROM reservation WHERE reservation_id=c) <> 'cancelled'
     OR (SELECT cancelled_at FROM reservation WHERE reservation_id=c) IS NULL
  THEN RAISE EXCEPTION 'FAIL 15：维修未保留在用记录或未取消后续预约'; END IF;
  CALL update_maintenance_status(ticket,'resolved');
  CALL expire_reservations(t+3*h);
  CALL expire_reservations(t+3*h);
  IF NOT EXISTS (SELECT 1 FROM v_reservation_detail WHERE reservation_id=b
                 AND status='completed' AND check_out_at=t+2*h)
     OR (SELECT status FROM seat WHERE seat_id=35) <> 'available'
     OR (SELECT status FROM reservation WHERE reservation_id=c) <> 'cancelled'
  THEN RAISE EXCEPTION 'FAIL 16：自动签退或恢复开放异常'; END IF;
END;
$v5$;

ROLLBACK;
SELECT 'PASS：全部 16 项验收通过；测试事务已回滚。' AS acceptance_result;
