-- 03  工单与座位联动
-- 联动方向为工单 → 座位 → 预约。触发器覆盖后台直接修改座位和通过工单报修两条路径。

-- 打开或重开工单时保留人为停用状态。仅在最后一张活动工单关闭后，才把维护中的座位恢复为可用。
CREATE OR REPLACE FUNCTION fn_maintenance_seat_sync()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('open', 'in_progress') THEN
    UPDATE seat SET status = 'maintenance' WHERE seat_id = NEW.seat_id AND status <> 'disabled';
  ELSIF TG_OP = 'UPDATE' AND OLD.status IN ('open', 'in_progress') THEN
    UPDATE seat s SET status = 'available'
    WHERE s.seat_id = NEW.seat_id AND s.status = 'maintenance'
      AND NOT EXISTS (
        SELECT 1 FROM maintenance_order m
        WHERE m.seat_id = NEW.seat_id AND m.order_id <> NEW.order_id
          AND m.status IN ('open', 'in_progress')
      );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_maintenance_seat_sync ON maintenance_order;
CREATE TRIGGER trg_maintenance_seat_sync
AFTER INSERT OR UPDATE OF status ON maintenance_order
FOR EACH ROW EXECUTE FUNCTION fn_maintenance_seat_sync();

-- 仅处理 status 更新。存在活动工单时手动开放会回滚；停用或维修时将超期未签到记录标为过期，其他待签到记录取消。
-- 工单与馆员直接修改座位共用同一入口。已签到者保留记录，仍能签退。
CREATE OR REPLACE FUNCTION fn_seat_status_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'available' AND EXISTS (
    SELECT 1 FROM maintenance_order WHERE seat_id = NEW.seat_id AND status IN ('open','in_progress')
  ) THEN
    RAISE EXCEPTION '请先处理该座位的未完成工单';
  ELSIF NEW.status <> 'available' THEN
    UPDATE reservation SET status = CASE WHEN starts_at + interval '15 minutes' <= now()
      THEN 'expired' ELSE 'cancelled' END
    WHERE seat_id = NEW.seat_id AND status = 'reserved';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_seat_status_guard ON seat;
CREATE TRIGGER trg_seat_status_guard AFTER UPDATE OF status ON seat
FOR EACH ROW EXECUTE FUNCTION fn_seat_status_guard();

-- 创建工单并返回完整行，外键校验座位与报告人。联动统一交给触发器，调用者无需二次更新。
CREATE OR REPLACE FUNCTION create_maintenance_order(
  p_seat_id bigint, p_reporter_id bigint, p_title text,
  p_description text, p_priority text DEFAULT 'medium'
) RETURNS maintenance_order LANGUAGE plpgsql AS $$
DECLARE v_result maintenance_order;
BEGIN
  INSERT INTO maintenance_order(seat_id, reporter_id, title, description, priority)
  VALUES (p_seat_id, p_reporter_id, p_title, p_description, p_priority)
  RETURNING * INTO v_result;
  RETURN v_result;
END;
$$;

-- 结束工单时保留首次解决时间；重新打开时清空解决时间。不存在的编号抛出业务异常。
CREATE OR REPLACE PROCEDURE update_maintenance_status(
  p_order_id bigint, p_status text, p_at timestamptz DEFAULT now()
) LANGUAGE plpgsql AS $$
BEGIN
  UPDATE maintenance_order
  SET status = p_status,
      resolved_at = CASE WHEN p_status IN ('resolved', 'closed') THEN COALESCE(resolved_at, p_at) ELSE NULL END
  WHERE order_id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION '维护工单不存在'; END IF;
END;
$$;
