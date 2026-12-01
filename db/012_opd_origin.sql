-- bkh-wait schema v12: OPD figures per exam room AND origin department
-- (ovst.main_dep, e.g. premium clinic 053), for logged-in staff.
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 013_*.sql.
--
-- RESTRICTED: aggregates only (no HN, VN or names of people), but the groups
-- can be very small and an origin can reveal sensitive care. They are NOT
-- suppressed, so only GET /api/opd/origins and /api/opd/history/origins
-- (staff session) may return them: never the public pages, the board or
-- the central API. Contract: src/lib/opd/origin-types.ts. Definitions:
-- scripts/lib/hosxp-opd.mjs header "Origins" and docs/opd-history.md.
--
--   opd_state_origin   today's live rows, replaced as a whole by every OPD
--                      sync in the same transaction as opd_state. The app
--                      only uses the rows of today written by the latest
--                      sync: code from before this migration leaves them
--                      as they are.
--   opd_daily_origin   finalized days only, written together with the steps
--                      of opd_daily from the same visits, so the steps add
--                      up to the room's (and seen too, except after
--                      --resteps, see below).
--   opd_daily.origins_at   when the origins of this room and day were
--                      computed. They are valid ONLY when
--                      origins_at = steps_at (both are now() of one
--                      transaction). NULL: not computed. Different: code
--                      from before this migration recomputed the steps
--                      (--resteps), so the origins no longer match them.
--                      Valid without rows: nobody was seen in that count.
--
-- origin_code '' = main_dep is empty or is not a department code; the
-- name is '' too. Otherwise the name is the one in kskdepartment at the
-- sync time.

-- ---------------------------------------------------------------------------
-- Live rows
-- ---------------------------------------------------------------------------
CREATE TABLE opd_state_origin (
  clinic_code       text NOT NULL REFERENCES his_opd_clinic (clinic_code) ON DELETE CASCADE,
  origin_code       text NOT NULL
    CONSTRAINT opd_state_origin_code_format CHECK (origin_code ~ '^[0-9A-Za-z]{0,3}$'),
  origin_name       text NOT NULL
    CONSTRAINT opd_state_origin_name_len CHECK (char_length(origin_name) <= 120),
  sync_run_id       bigint NOT NULL REFERENCES sync_run (id),
  visit_date        date NOT NULL,
  -- opd_state.visits_today split by origin (display order only)
  visits            integer NOT NULL CONSTRAINT opd_state_origin_visits_nonneg CHECK (visits >= 0),
  -- waiting now: visits, those over 180 min, longest minutes (NULL = none)
  screen_waiting    integer NOT NULL CONSTRAINT opd_state_origin_screen_waiting_nonneg CHECK (screen_waiting >= 0),
  screen_over180    integer NOT NULL,
  screen_longest    integer,
  doctor_waiting    integer NOT NULL CONSTRAINT opd_state_origin_doctor_waiting_nonneg CHECK (doctor_waiting >= 0),
  doctor_over180    integer NOT NULL,
  doctor_longest    integer,
  seen              integer NOT NULL CONSTRAINT opd_state_origin_seen_nonneg CHECK (seen >= 0),
  -- sum of minutes and number of the completed waits (0..480 min each)
  reg_screen_sum    integer NOT NULL,
  reg_screen_n      integer NOT NULL,
  screen_doctor_sum integer NOT NULL,
  screen_doctor_n   integer NOT NULL,
  left_without_doctor integer NOT NULL CONSTRAINT opd_state_origin_left_nonneg CHECK (left_without_doctor >= 0),
  PRIMARY KEY (clinic_code, origin_code),
  CONSTRAINT opd_state_origin_over180_range CHECK (
    screen_over180 BETWEEN 0 AND screen_waiting AND doctor_over180 BETWEEN 0 AND doctor_waiting),
  -- coalesce: a CHECK that evaluates to NULL would pass
  CONSTRAINT opd_state_origin_longest_range CHECK (
    CASE WHEN screen_waiting = 0 THEN screen_longest IS NULL
         ELSE coalesce(screen_longest BETWEEN 0 AND 480, false) END
    AND CASE WHEN doctor_waiting = 0 THEN doctor_longest IS NULL
             ELSE coalesce(doctor_longest BETWEEN 0 AND 480, false) END),
  CONSTRAINT opd_state_origin_waits_range CHECK (
    reg_screen_n BETWEEN 0 AND seen AND reg_screen_sum BETWEEN 0 AND reg_screen_n * 480
    AND screen_doctor_n BETWEEN 0 AND seen AND screen_doctor_sum BETWEEN 0 AND screen_doctor_n * 480)
);

-- ---------------------------------------------------------------------------
-- Finalized days. Only origins with visits seen have a row.
-- seen comes from the same count as the steps. After --resteps it can
-- differ from the frozen opd_daily.seen, but steps_n is never above it.
-- ---------------------------------------------------------------------------
CREATE TABLE opd_daily_origin (
  visit_date           date NOT NULL,
  clinic_code          text NOT NULL,
  origin_code          text NOT NULL
    CONSTRAINT opd_daily_origin_code_format CHECK (origin_code ~ '^[0-9A-Za-z]{0,3}$'),
  origin_name          text NOT NULL
    CONSTRAINT opd_daily_origin_name_len CHECK (char_length(origin_name) <= 120),
  seen                 integer NOT NULL CONSTRAINT opd_daily_origin_seen_positive CHECK (seen > 0),
  steps_n              integer NOT NULL,
  step_wait_screen_sec bigint NOT NULL,
  step_screen_sec      bigint NOT NULL,
  step_wait_doctor_sec bigint NOT NULL,
  step_doctor_sec      bigint NOT NULL,
  step_wait_rx_sec     bigint NOT NULL,
  PRIMARY KEY (visit_date, clinic_code, origin_code),
  -- a room without an opd_daily row has no origins either
  CONSTRAINT opd_daily_origin_room_fk FOREIGN KEY (visit_date, clinic_code)
    REFERENCES opd_daily (visit_date, clinic_code) ON DELETE CASCADE,
  CONSTRAINT opd_daily_origin_steps_n_range CHECK (steps_n BETWEEN 0 AND seen),
  -- each step of a visit is at most 480 min (28800 s)
  CONSTRAINT opd_daily_origin_steps_range CHECK (
    step_wait_screen_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_screen_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_wait_doctor_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_doctor_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_wait_rx_sec BETWEEN 0 AND steps_n * 28800::bigint)
);

-- Covered by the table-level grants of db/005.
ALTER TABLE opd_daily ADD COLUMN origins_at timestamptz;

-- ---------------------------------------------------------------------------
-- Privileges. The default privileges of db/setup.sql granted the app
-- read-write on every new table: take that back, then SELECT only.
-- The sync role replaces opd_state_origin without reading it; its DELETE of
-- some rows of opd_daily_origin needs SELECT for the WHERE.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_state_origin, opd_daily_origin FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_state_origin, opd_daily_origin FROM bkh_wait_sync;
    GRANT INSERT, DELETE ON opd_state_origin TO bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_daily_origin TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/012_opd_origin.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_state_origin, opd_daily_origin FROM bkh_wait_app;
    GRANT SELECT ON opd_state_origin, opd_daily_origin TO bkh_wait_app;
  END IF;
END
$$;
