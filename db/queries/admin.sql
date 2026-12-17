-- name: orders
SELECT m.order_id,m.seat_id,s.seat_code,m.title,m.description,m.priority,m.status,
       m.created_at,m.resolved_at,u.display_name AS reporter
FROM maintenance_order m JOIN seat s ON s.seat_id=m.seat_id JOIN app_user u ON u.user_id=m.reporter_id
ORDER BY CASE m.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,m.created_at DESC;

-- name: updateOrder
CALL update_maintenance_status($1,$2,now());

-- name: setSeatStatus
UPDATE seat SET status=$1 WHERE seat_id=$2 RETURNING seat_id;

-- name: addSeat
INSERT INTO seat(zone_id,seat_code,position,has_power,accessible)
VALUES($1,$2,ST_Point($3,$4),$5,$6) RETURNING seat_id;

-- name: updateZone
UPDATE zone SET max_booking_minutes=$1,is_quiet=$2 WHERE zone_id=$3;

-- name: updateFloor
UPDATE floor SET open_time=$1, close_time=$2 WHERE floor_id=$3 RETURNING floor_id;

-- name: deleteReservation
DELETE FROM reservation WHERE reservation_id=$1 AND status IN ('cancelled','expired') AND NOT EXISTS (SELECT 1 FROM usage_record u WHERE u.reservation_id=reservation.reservation_id) RETURNING reservation_id;

-- name: creditHistory
WITH page AS (
  SELECT r.reservation_id AS id, r.user_id, u.account, u.display_name, s.seat_code, r.starts_at, r.status
  FROM reservation r JOIN app_user u USING (user_id) JOIN seat s USING (seat_id)
  WHERE r.source = 'user' AND r.status = $1 AND ($3::bigint IS NULL OR r.reservation_id < $3)
    AND ($2::text = '' OR strpos(lower(u.account),lower($2)) > 0
         OR strpos(lower(u.display_name),lower($2)) > 0 OR r.reservation_id::text = $2)
  ORDER BY r.reservation_id DESC LIMIT 21
)
SELECT p.id, p.account, p.display_name AS "displayName", p.seat_code AS "seatCode",
       p.starts_at AS "startsAt", p.status, c.violation_count AS "violationCount",
       c.last_violation_at AS "lastViolationAt", c.penalty_until AS "penaltyUntil",
       c.can_reserve AS "canReserve", c.credit_status AS "creditStatus"
FROM page p JOIN v_user_credit c USING (user_id) ORDER BY p.id DESC;
