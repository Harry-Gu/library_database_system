-- name: begin
BEGIN;

-- name: commit
COMMIT;

-- name: rollback
ROLLBACK;

-- name: inspectSchema
SELECT to_regclass('public.app_user') AS users, to_regclass('public.v_user_credit') AS credit,
       to_regprocedure('public.booking_time_error(bigint,timestamptz,timestamptz,boolean)') AS policy;

-- name: sweep
CALL expire_reservations();

-- name: reconcile
UPDATE seat SET status = status WHERE status <> 'available';
