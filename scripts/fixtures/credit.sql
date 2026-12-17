-- 仅供独立内存 API 验收。默认演示库不会导入本文件。
INSERT INTO reservation(user_id,seat_id,starts_at,ends_at,status)
SELECT 1,35,t,t+interval '1 hour','expired'
FROM generate_series(1,4) d
CROSS JOIN LATERAL (SELECT now()-d*interval '24 hours'-interval '15 minutes' t) e;
