-- 02  预约生命周期
-- 写入函数和触发器在调用方事务内运行。任一步抛错都会撤销本次操作。所有时刻均为 timestamptz。

-- 更新前检查状态迁移。终态不能回退；保持 reserved 时禁止原地更改用户、座位或时段。
-- 取消时间缺省时用数据库事务时间补齐。插入时的默认值和区间冲突由表定义负责。
CREATE OR REPLACE FUNCTION fn_reservation_status_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NOT (
    (OLD.status = 'reserved' AND NEW.status IN ('checked_in', 'cancelled', 'expired')) OR
    (OLD.status = 'checked_in' AND NEW.status = 'completed')
  ) THEN
    RAISE EXCEPTION '预约状态不允许从 % 变更为 %', OLD.status, NEW.status;
  END IF;
  IF NEW.status = 'cancelled' AND NEW.cancelled_at IS NULL THEN
    NEW.cancelled_at := now();
  END IF;
  IF OLD.status = 'reserved' AND NEW.status = 'reserved' AND
     (OLD.seat_id, OLD.user_id, OLD.starts_at, OLD.ends_at)
       IS DISTINCT FROM (NEW.seat_id, NEW.user_id, NEW.starts_at, NEW.ends_at) THEN
    RAISE EXCEPTION '预约创建后不可改换用户、座位或时段，请取消后重新预约';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reservation_status_guard ON reservation;
CREATE TRIGGER trg_reservation_status_guard
BEFORE UPDATE ON reservation FOR EACH ROW EXECUTE FUNCTION fn_reservation_status_guard();

-- 插入使用记录前要求预约已签到，因此签到函数先更新预约再登记使用。
-- 后续只允许补签退时间，签到时刻不可改。每笔预约至多一条使用记录由 UNIQUE 保证。
CREATE OR REPLACE FUNCTION fn_usage_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status text;
BEGIN
  SELECT status INTO v_status FROM reservation WHERE reservation_id = NEW.reservation_id;
  IF TG_OP = 'INSERT' AND v_status <> 'checked_in' THEN
    RAISE EXCEPTION '仅已签到预约可以建立使用记录';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.check_in_at <> NEW.check_in_at THEN
    RAISE EXCEPTION '签到时间创建后不可修改';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_usage_guard ON usage_record;
CREATE TRIGGER trg_usage_guard
BEFORE INSERT OR UPDATE ON usage_record FOR EACH ROW EXECUTE FUNCTION fn_usage_guard();

-- 共享时段规则。按上海本地日判断同日和开闭馆，时长按真实时间差计算。
-- 模拟历史数据只跳过过去时间检查。调用者必须传入已存在的区域，找不到区域时标量查询也返回 NULL。
-- 单一时段策略。NULL 表示可约，其他值直接用作创建失败的原因。
CREATE OR REPLACE FUNCTION booking_time_error(
  p_zone_id bigint, p_start timestamptz, p_end timestamptz, p_history boolean DEFAULT false
) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL OR p_end <= p_start THEN '结束时间必须晚于开始时间'
    WHEN NOT p_history AND p_start < now() - interval '1 minute' THEN '预约开始时间不能早于当前时间'
    WHEN p_end - p_start < interval '30 minutes' THEN '单次预约至少 30 分钟'
    WHEN p_end - p_start > make_interval(mins => z.max_booking_minutes)
      THEN format('超过该区域最长预约时长 %s 分钟', z.max_booking_minutes)
    WHEN t.a::date <> t.b::date THEN '预约须在同一天内完成'
    WHEN t.a::time < COALESCE(f.open_time,l.open_time) OR t.b::time > COALESCE(f.close_time,l.close_time)
      THEN format('预约时段超出%s开放时间 %s—%s', f.name,
                  COALESCE(f.open_time,l.open_time), COALESCE(f.close_time,l.close_time))
  END
  FROM zone z JOIN floor f USING (floor_id) JOIN library l USING (library_id)
  CROSS JOIN (SELECT p_start AT TIME ZONE 'Asia/Shanghai' AS a,
                     p_end AT TIME ZONE 'Asia/Shanghai' AS b) t
  WHERE z.zone_id = p_zone_id;
$$;

-- 先锁用户再锁座位，复查状态后调用共享时段规则。锁持续到事务结束。
-- 同用户、同座位的时间重叠最终由两条 GiST 排除约束裁决，冲突返回 23P01。
CREATE OR REPLACE FUNCTION create_reservation(
  p_user_id bigint, p_seat_id bigint, p_starts_at timestamptz,
  p_ends_at timestamptz, p_source text DEFAULT 'user'
) RETURNS reservation LANGUAGE plpgsql AS $$
DECLARE v_until timestamptz; v_seat seat; v_error text; v_result reservation;
BEGIN
  PERFORM 1 FROM app_user WHERE user_id = p_user_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '用户不存在或已停用'; END IF;
  IF p_source = 'user' THEN
    -- 填补后台两次扫描之间的时间差。拒绝时事务回滚，后台下一次扫描会持久化过期状态。
    UPDATE reservation SET status = 'expired'
    WHERE user_id = p_user_id AND source = 'user' AND status = 'reserved'
      AND starts_at <= now() - interval '15 minutes';
    SELECT penalty_until INTO v_until FROM v_user_credit WHERE user_id = p_user_id;
    IF v_until IS NOT NULL THEN
      RAISE EXCEPTION '因多次爽约，暂停新预约至 %（北京时间）',
        to_char(v_until AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI:SS')
        USING ERRCODE = 'P7001';
    END IF;
  END IF;
  SELECT * INTO v_seat FROM seat WHERE seat_id = p_seat_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '座位不存在'; END IF;
  IF v_seat.status <> 'available' THEN RAISE EXCEPTION '座位当前不可预约（%）', v_seat.status; END IF;
  v_error := booking_time_error(v_seat.zone_id, p_starts_at, p_ends_at, p_source = 'simulation');
  IF v_error IS NOT NULL THEN RAISE EXCEPTION '%', v_error; END IF;
  INSERT INTO reservation(user_id, seat_id, starts_at, ends_at, source)
  VALUES (p_user_id, p_seat_id, p_starts_at, p_ends_at, p_source)
  RETURNING * INTO v_result;
  RETURN v_result;
END;
$$;

-- 单条条件更新完成归属、状态和签到期限检查，避免先读后改。已错过期限的记录交给定时任务。
CREATE OR REPLACE FUNCTION cancel_reservation(
  p_reservation_id bigint, p_user_id bigint, p_at timestamptz DEFAULT now()
) RETURNS reservation LANGUAGE plpgsql AS $$
DECLARE v_result reservation;
BEGIN
  UPDATE reservation SET status = 'cancelled', cancelled_at = p_at
  WHERE reservation_id = p_reservation_id AND user_id = p_user_id AND status = 'reserved'
    AND p_at < starts_at + interval '15 minutes'
  RETURNING * INTO v_result;
  IF v_result.reservation_id IS NULL THEN RAISE EXCEPTION '预约不存在、无权操作或已不可取消'; END IF;
  RETURN v_result;
END;
$$;

-- 先锁可用座位再锁本人的预约，与维修路径保持锁顺序一致。
-- 签到窗口左闭右开，恰好迟到 15 分钟即拒绝，即使后台还未更新状态。
CREATE OR REPLACE FUNCTION check_in_reservation(
  p_reservation_id bigint, p_user_id bigint, p_at timestamptz DEFAULT now()
) RETURNS usage_record LANGUAGE plpgsql AS $$
DECLARE v_res reservation; v_usage usage_record;
BEGIN
  -- 与报修、预约保持座位在先、预约在后的锁顺序。
  PERFORM 1 FROM seat s JOIN reservation r ON r.seat_id = s.seat_id
  WHERE r.reservation_id = p_reservation_id AND r.user_id = p_user_id
    AND s.status = 'available' FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION '预约不存在或座位已不可用'; END IF;
  SELECT * INTO v_res FROM reservation
  WHERE reservation_id = p_reservation_id AND user_id = p_user_id FOR UPDATE;
  IF v_res.reservation_id IS NULL OR v_res.status <> 'reserved' THEN
    RAISE EXCEPTION '预约不存在、无权操作或当前状态不可签到';
  END IF;
  IF p_at < v_res.starts_at - interval '15 minutes' OR p_at >= LEAST(v_res.ends_at, v_res.starts_at + interval '15 minutes') THEN
    RAISE EXCEPTION '请在开始前 15 分钟至开始后 15 分钟内签到，逾时释放';
  END IF;
  UPDATE reservation SET status = 'checked_in' WHERE reservation_id = v_res.reservation_id;
  INSERT INTO usage_record(reservation_id, check_in_at) VALUES (v_res.reservation_id, p_at)
  RETURNING * INTO v_usage;
  RETURN v_usage;
END;
$$;

-- 锁定本人正在使用的预约。签退时间最多记到预约结束，先关闭使用记录再把预约改为 completed。
CREATE OR REPLACE FUNCTION check_out_reservation(
  p_reservation_id bigint, p_user_id bigint, p_at timestamptz DEFAULT now()
) RETURNS usage_record LANGUAGE plpgsql AS $$
DECLARE v_usage usage_record; v_end timestamptz;
BEGIN
  SELECT ends_at INTO v_end FROM reservation
  WHERE reservation_id = p_reservation_id AND user_id = p_user_id AND status = 'checked_in'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '仅本人已签到预约可以签退'; END IF;
  UPDATE usage_record SET check_out_at = LEAST(p_at, v_end)
  WHERE reservation_id = p_reservation_id AND check_out_at IS NULL
  RETURNING * INTO v_usage;
  IF v_usage.usage_id IS NULL THEN RAISE EXCEPTION '使用记录不存在或已签退'; END IF;
  UPDATE reservation SET status = 'completed' WHERE reservation_id = p_reservation_id;
  RETURN v_usage;
END;
$$;

-- 周期任务和启动补偿共用此过程。先释放未签到记录，再处理已到期的在用预约。
-- SKIP LOCKED 使其他事务正在签退的行留给下一轮；终态行不会被重复结算。
CREATE OR REPLACE PROCEDURE expire_reservations(p_now timestamptz DEFAULT now())
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE reservation SET status = 'expired'
  WHERE status = 'reserved' AND starts_at <= p_now - interval '15 minutes';

  -- 复用签退流程，以预约结束时间结算，避免服务重启后多计使用时长。
  PERFORM check_out_reservation(r.reservation_id, r.user_id, r.ends_at)
  FROM (SELECT reservation_id, user_id, ends_at FROM reservation
        WHERE status = 'checked_in' AND ends_at <= p_now
        ORDER BY reservation_id FOR UPDATE SKIP LOCKED) r;
END;
$$;
