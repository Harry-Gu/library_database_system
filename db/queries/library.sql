-- name: userReservations
SELECT * FROM v_reservation_detail WHERE user_id=$1 ORDER BY starts_at DESC LIMIT 40;

-- name: postgisVersion
SELECT postgis_version() AS version;

-- name: floorSeats
SELECT * FROM get_floor_seats($1, $2::timestamptz, $3::timestamptz)
WHERE ($4::bigint = 0 OR zone_id = $4)
  AND ($5::boolean = false OR has_power)
  AND ($6::boolean = false OR near_window)
  AND ($7::boolean = false OR has_lamp)
  AND ($8::boolean = false OR accessible);

-- name: availability
SELECT * FROM get_zone_availability($1::timestamptz, $2::timestamptz);

-- name: recommendations
SELECT * FROM recommend_seats($1::timestamptz, $2::timestamptz, $3, $4, $5, $6, $7, 3);

-- name: operations
SELECT * FROM (
  SELECT 'reservation' AS kind, r.created_at AS at, u.display_name AS actor,
         r.status AS action, s.seat_code AS target, r.reservation_id::text AS ref
  FROM reservation r JOIN app_user u ON u.user_id=r.user_id JOIN seat s ON s.seat_id=r.seat_id
  UNION ALL
  SELECT 'maintenance', m.created_at, u.display_name, m.status, s.seat_code, m.order_id::text
  FROM maintenance_order m JOIN app_user u ON u.user_id=m.reporter_id JOIN seat s ON s.seat_id=m.seat_id
) events ORDER BY at DESC LIMIT 16;

-- name: floors
SELECT f.floor_id, f.level_no, f.name, f.height_m, f.description,
       f.open_time::text AS open_time, f.close_time::text AS close_time,
       COALESCE(f.open_time, l.open_time)::text AS effective_open,
       COALESCE(f.close_time, l.close_time)::text AS effective_close,
       ST_AsGeoJSON(f.outline) AS outline_geo, ST_AsGeoJSON(f.atrium) AS atrium_geo,
       z.zone_id, z.name AS zone_name, z.zone_type, z.max_booking_minutes, z.is_quiet,
       z.description AS zone_description, ST_AsGeoJSON(z.boundary) AS boundary_geo,
       ST_X(ST_Centroid(z.boundary)) AS label_x, ST_Y(ST_Centroid(z.boundary)) AS label_y
FROM floor f JOIN library l ON l.library_id = f.library_id
LEFT JOIN zone z ON z.floor_id = f.floor_id
ORDER BY f.level_no, z.zone_id;

-- name: totals
SELECT (SELECT count(*)::int FROM seat) AS total_seats,
(SELECT sum(free_seats)::int FROM get_zone_availability(now(), now() + interval '30 minutes')) AS available_now,
(SELECT count(*)::int FROM reservation WHERE status IN ('reserved','checked_in') AND ends_at > now()) AS active_reservations,
(SELECT count(*)::int FROM maintenance_order WHERE status IN ('open','in_progress')) AS open_orders;

-- name: daily
SELECT usage_date::text AS date, sum(reservation_count)::int AS reservations,
       sum(completed_count)::int AS completed
FROM v_floor_daily_stats GROUP BY usage_date ORDER BY usage_date DESC LIMIT 14;

-- name: floorStats
SELECT f.floor_id, f.name, count(s.seat_id)::int AS seats,
 count(s.seat_id) FILTER (WHERE EXISTS (
   SELECT 1 FROM reservation r WHERE r.seat_id = s.seat_id AND r.status = 'checked_in'
   AND r.time_range && tstzrange(now(), now() + interval '1 minute', '[)')
 ))::int AS occupied,
 (SELECT count(*)::int FROM reservation r JOIN seat s2 ON s2.seat_id=r.seat_id
   JOIN zone z2 ON z2.zone_id=s2.zone_id WHERE z2.floor_id=f.floor_id
   AND r.starts_at >= now() - interval '7 days') AS reservations
FROM floor f JOIN zone z ON z.floor_id=f.floor_id JOIN seat s ON s.zone_id=z.zone_id
GROUP BY f.floor_id, f.name ORDER BY f.level_no;

-- name: credit
SELECT violation_count AS "violationCount", last_violation_at AS "lastViolationAt",
       penalty_until AS "penaltyUntil", can_reserve AS "canReserve", credit_status AS "creditStatus"
FROM v_user_credit WHERE user_id = $1;
