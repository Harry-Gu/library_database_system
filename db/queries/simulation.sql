-- name: simUsers
SELECT user_id,display_name FROM app_user WHERE account LIKE 'sim%' AND status='active' ORDER BY user_id;

-- name: simReserved
SELECT r.reservation_id,r.user_id,s.seat_code,r.starts_at FROM reservation r JOIN seat s ON s.seat_id=r.seat_id
WHERE r.source='simulation' AND r.status='reserved' ORDER BY r.starts_at LIMIT 120;

-- name: simChecked
SELECT r.reservation_id,r.user_id,s.seat_code,u.check_in_at,r.ends_at FROM reservation r
JOIN seat s ON s.seat_id=r.seat_id JOIN usage_record u ON u.reservation_id=r.reservation_id
WHERE r.source='simulation' AND r.status='checked_in' ORDER BY r.starts_at LIMIT 120;

-- name: reportable
SELECT s.seat_id,s.seat_code FROM seat s WHERE s.status='available' AND NOT EXISTS (
  SELECT 1 FROM maintenance_order m WHERE m.seat_id=s.seat_id AND m.status IN ('open','in_progress'))
AND NOT EXISTS (
  SELECT 1 FROM reservation r WHERE r.seat_id=s.seat_id AND r.source='user'
  AND r.status IN ('reserved','checked_in'));

-- name: candidates
SELECT seat_id, seat_code FROM get_floor_seats(NULL, $1, $2)
WHERE display_status = 'available' AND (NOT $3::boolean OR has_power);
