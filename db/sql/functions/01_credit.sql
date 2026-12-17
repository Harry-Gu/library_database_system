-- 每位用户一行。只统计真实预约，排除模拟器生成的历史和未来事件。
-- 事件时间取签到截止时刻，避免服务停机补扫改变处罚期限。
-- 每个窗口两端都计入。窗口长 720 小时，处罚长 168 小时。
-- 最早仍可能影响当前权限的记录距今 888 小时（30 + 7 天）。
CREATE OR REPLACE VIEW v_user_credit AS
SELECT u.user_id, c.violation_count, c.last_violation_at, c.penalty_until,
       c.penalty_until IS NULL AS can_reserve,
       CASE WHEN c.penalty_until IS NOT NULL THEN 'restricted'
            WHEN c.violation_count >= 2 THEN 'warning' ELSE 'normal' END AS credit_status
FROM app_user u
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE missed_at >= now() - interval '720 hours')::int AS violation_count,
         max(missed_at) FILTER (WHERE missed_at >= now() - interval '720 hours') AS last_violation_at,
         max(missed_at + interval '168 hours') FILTER (
           WHERE strikes >= 3 AND missed_at > now() - interval '168 hours'
         ) AS penalty_until
  FROM (
    -- 先按每次事件计算当时的次数，然后取最近仍生效的处罚。
    -- 删除一条过期预约会重算所有受其影响的后续事件。
    SELECT starts_at + interval '15 minutes' AS missed_at,
           count(*) OVER (ORDER BY starts_at RANGE BETWEEN interval '720 hours' PRECEDING AND CURRENT ROW) AS strikes
    FROM reservation
    WHERE user_id = u.user_id AND source = 'user' AND status = 'expired'
      AND starts_at BETWEEN now() - interval '888 hours 15 minutes' AND now() - interval '15 minutes'
  ) events
) c;

COMMENT ON VIEW v_user_credit IS '真实预约的滚动爽约统计与当前处罚。can_reserve 只表示信用许可，账号状态另行校验。';
