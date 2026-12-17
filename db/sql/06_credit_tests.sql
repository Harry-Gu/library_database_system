-- 在测试库中执行，固定 now()，结尾回滚。使用独立用户，以免影响演示账号。
BEGIN;
DO $credit$
DECLARE
  uid bigint;
  c v_user_credit;
  slot timestamptz := (((now() AT TIME ZONE 'Asia/Shanghai')::date + 8) + time '10:00') AT TIME ZONE 'Asia/Shanghai';
  rid bigint;
  rejected boolean := false;
BEGIN
  INSERT INTO app_user(account,display_name,password_hash,role)
    VALUES ('test-credit-window','测试信用窗口','!','reader') RETURNING user_id INTO uid;
  INSERT INTO reservation(user_id,seat_id,starts_at,ends_at,status,source)
    SELECT uid,35,now()-interval '2 hours',now()-interval '1 hour',s,src
    FROM (VALUES ('expired','simulation'),('cancelled','user')) AS v(s,src);
  SELECT * INTO STRICT c FROM v_user_credit WHERE user_id=uid;
  IF c.violation_count<>0 OR c.credit_status<>'normal' THEN RAISE EXCEPTION '取消或模拟被计入'; END IF;

  -- 第一次与第三次相距恰好 30 天。今天第一次已滑出计数范围，仍应追溯当时的窗口。
  INSERT INTO reservation(user_id,seat_id,starts_at,ends_at,status)
    SELECT uid,35,t,t+interval '1 hour','expired'
    FROM (VALUES (36),(20)) v(days_ago)
    CROSS JOIN LATERAL (SELECT now()-days_ago*interval '24 hours'-interval '15 minutes' t) a;
  INSERT INTO reservation(user_id,seat_id,starts_at,ends_at,status)
    VALUES(uid,35,now()-interval '144 hours 15 minutes',now()-interval '143 hours 15 minutes','expired')
    RETURNING reservation_id INTO rid;
  SELECT * INTO STRICT c FROM v_user_credit WHERE user_id=uid;
  IF c.violation_count<>2 OR c.can_reserve OR c.penalty_until IS DISTINCT FROM now()+interval '24 hours'
    THEN RAISE EXCEPTION '30 天边界或滑窗延续处理失败'; END IF;
  BEGIN
    PERFORM create_reservation(uid,35,slot,slot+interval '1 hour');
  EXCEPTION WHEN SQLSTATE 'P7001' THEN rejected:=true;
  END;
  IF NOT rejected THEN RAISE EXCEPTION '未限制新预约'; END IF;

  DELETE FROM reservation WHERE reservation_id=rid;
  SELECT * INTO STRICT c FROM v_user_credit WHERE user_id=uid;
  IF NOT c.can_reserve OR c.violation_count<>1 THEN RAISE EXCEPTION '删除后未重算'; END IF;
  DELETE FROM reservation WHERE user_id=uid;
  INSERT INTO reservation(user_id,seat_id,starts_at,ends_at,status)
    SELECT uid,35,t,t+interval '1 hour','expired'
    FROM (VALUES (9),(8),(7)) v(days_ago)
    CROSS JOIN LATERAL (SELECT now()-days_ago*interval '24 hours'-interval '15 minutes' t) a;
  SELECT * INTO STRICT c FROM v_user_credit WHERE user_id=uid;
  IF c.violation_count<>3 OR NOT c.can_reserve OR c.penalty_until IS NOT NULL
    THEN RAISE EXCEPTION '满 7 天应解除限制'; END IF;
  PERFORM create_reservation(uid,35,slot,slot+interval '1 hour');
  INSERT INTO reservation(user_id,seat_id,starts_at,ends_at)
    VALUES(uid,35,now()-interval '15 minutes',now()+interval '45 minutes');
  rejected:=false;
  BEGIN
    PERFORM create_reservation(uid,35,slot+interval '1 hour',slot+interval '2 hours');
  EXCEPTION WHEN SQLSTATE 'P7001' THEN rejected:=true;
  END;
  IF NOT rejected THEN RAISE EXCEPTION '两次定时扫描间可绕过限制'; END IF;
  CALL expire_reservations();
  SELECT * INTO STRICT c FROM v_user_credit WHERE user_id=uid;
  IF c.violation_count<>4 OR c.penalty_until IS DISTINCT FROM now()+interval '168 hours'
    THEN RAISE EXCEPTION '再次违约期限错误'; END IF;
END;
$credit$;
ROLLBACK;
