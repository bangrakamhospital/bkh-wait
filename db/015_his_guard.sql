-- bkh-wait schema v15: HOSxP guard of the OPD sync worker (no retry storms
-- on the live hospital server). Applied by scripts/db-migrate.mjs (owner
-- account, search_path = wait, one transaction). Never edit after it was
-- applied: add 016_*.sql.
--
-- One row per job ('opd' = a run of scripts/sync-opd.mjs, 'opd_routes' =
-- a route refresh). A job reads HOSxP only after it set not_before to the
-- end of its lease, which it can do only when not_before has passed
-- (scripts/lib/pg-sync.mjs tryGuard). A killed run therefore blocks the
-- next ones only until its lease ends. failures = heavy failures in a row
-- (timeout, killed query, ...); after one, not_before is set 15, 30, then
-- 60 min ahead. Times only: no patient data.
--
-- Written and read ONLY by the worker (role bkh_wait_sync). Not used by
-- the web app. Code from before this migration does not use the table.
--
-- To let the worker try again at once (e.g. after HOSxP was fixed):
--   UPDATE wait.his_guard SET not_before = now(), failures = 0;

CREATE TABLE his_guard (
  job        text PRIMARY KEY CONSTRAINT his_guard_job_valid CHECK (job IN ('opd', 'opd_routes')),
  not_before timestamptz NOT NULL,
  failures   integer NOT NULL DEFAULT 0 CONSTRAINT his_guard_failures_nonneg CHECK (failures >= 0),
  updated_at timestamptz NOT NULL
);

-- The default privileges of db/setup.sql granted the app read-write on
-- every new table: take that back. The worker needs no DELETE.
REVOKE ALL ON his_guard FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON his_guard FROM bkh_wait_sync;
    GRANT SELECT, INSERT, UPDATE ON his_guard TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/015_his_guard.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON his_guard FROM bkh_wait_app;
  END IF;
END
$$;
