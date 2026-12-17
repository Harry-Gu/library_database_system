-- 05  预约明细与楼层统计
-- 只读视图按业务维度关联表，避免在预约行冗余保存楼层名或读者名。

-- 一条预约对应一行。使用记录为可选关联，未签到时两个打卡时间均为空。调用方另行限制用户范围。
CREATE OR REPLACE VIEW v_reservation_detail AS
SELECT r.reservation_id, r.user_id, u.display_name, r.seat_id, s.seat_code,
       z.zone_id, z.name AS zone_name, f.floor_id, f.level_no, f.name AS floor_name,
       r.starts_at, r.ends_at, r.status, r.source, r.created_at, r.cancelled_at,
       ur.check_in_at, ur.check_out_at
FROM reservation r
JOIN app_user u ON u.user_id = r.user_id
JOIN seat s ON s.seat_id = r.seat_id
JOIN zone z ON z.zone_id = s.zone_id
JOIN floor f ON f.floor_id = z.floor_id
LEFT JOIN usage_record ur ON ur.reservation_id = r.reservation_id;

-- 按预约开始日归属上海自然日。预约总数含取消和过期记录，平均使用分钟数只计算有签退时间的行。
CREATE OR REPLACE VIEW v_floor_daily_stats AS
SELECT f.floor_id, f.name AS floor_name,
       (r.starts_at AT TIME ZONE 'Asia/Shanghai')::date AS usage_date,
       count(*) AS reservation_count,
       count(*) FILTER (WHERE r.status = 'completed') AS completed_count,
       count(*) FILTER (WHERE r.status = 'cancelled') AS cancelled_count,
       round(avg(EXTRACT(EPOCH FROM (ur.check_out_at - ur.check_in_at)) / 60)
         FILTER (WHERE ur.check_out_at IS NOT NULL), 1) AS avg_use_minutes
FROM reservation r
JOIN seat s ON s.seat_id = r.seat_id
JOIN zone z ON z.zone_id = s.zone_id
JOIN floor f ON f.floor_id = z.floor_id
LEFT JOIN usage_record ur ON ur.reservation_id = r.reservation_id
GROUP BY f.floor_id, f.name, (r.starts_at AT TIME ZONE 'Asia/Shanghai')::date;
