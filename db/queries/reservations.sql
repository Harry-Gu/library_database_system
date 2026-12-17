-- name: reservationDetail
SELECT * FROM v_reservation_detail WHERE reservation_id=$1;

-- name: createReservation
SELECT (create_reservation($1, $2, $3::timestamptz, $4::timestamptz, $5)).reservation_id;

-- name: report
SELECT (create_maintenance_order($1,$2,$3,$4,$5)).order_id;

-- name: cancel
SELECT cancel_reservation($1,$2,COALESCE($3::timestamptz, now()));

-- name: checkIn
SELECT check_in_reservation($1,$2,COALESCE($3::timestamptz, now()));

-- name: checkOut
SELECT check_out_reservation($1,$2,COALESCE($3::timestamptz, now()));
