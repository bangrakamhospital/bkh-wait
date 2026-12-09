-- bkh-wait schema v19: OPD waits in the provincial grouping (/opd/history
-- "แบบจังหวัด", like the provincial dashboard
-- https://datacenter.plkhealth.go.th/opd-wait/).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 020_*.sql.
--
-- One row per finalized day and group of the whole hospital (all clinics,
-- hidden and merged ones too; not split by clinic). Definitions:
-- scripts/lib/hosxp-opd.mjs header "Service steps" (provincial groups) and
-- docs/opd-history.md "แบบจังหวัด".
--   period    'AM' = registered (vsttime) before 12:00:00, else 'PM'
--   appt      ovst.ovstist = '02' (นัด); false = any other value or NULL
--   lab       a lab_head row of the visit with item_count > 0
--   xray      an xray_report row of the visit with xray_status_id <> 4
--   special   an opitemrece row of the visit with income '09'
-- At most 2 x 2^4 = 32 rows a day; only groups with seen > 0 have a row.
--   seen      visits seen by a doctor (the same visits as opd_daily.seen)
--   steps_n and the five sums of whole seconds: the visits of the group
--             that qualify for the service steps of db/011 (all six times,
--             in order, no step over 480 min), exactly as opd_daily.
-- Aggregates only: no HN, VN, names or times of single visits.
--
-- Validity (like steps_nolab_at of db/017 and origins_at of db/012): the
-- rows of a day are written in the transaction that writes the steps of
-- that day (finalizing, --resteps, the backfill, backfill-opd.mjs
-- --steps-only), with computed_at = now(), and that transaction also sets
-- opd_daily.groups_at = now() = steps_at in every row it writes steps to.
-- The groups of a day are valid ONLY when every opd_daily row of the day
-- has groups_at = steps_at, and the group rows have computed_at = that
-- steps_at. Valid without rows: nobody was seen in that count.
-- Code from before this migration never writes them: a day that it
-- finalizes keeps groups_at NULL, and its --resteps changes steps_at but not
-- groups_at, so stale groups are never shown (they stay until the next
-- recompute of the day replaces them). Rows of a day whose opd_daily rows
-- were deleted are never shown either (no FK: the groups are not per clinic).
-- Nothing is computed here: every stored day stays without groups until it
-- is recomputed (README "Upgrade notes for 019").

CREATE TABLE opd_daily_group (
  visit_date           date NOT NULL,
  period               text NOT NULL CONSTRAINT opd_daily_group_period CHECK (period IN ('AM', 'PM')),
  appt                 boolean NOT NULL,
  lab                  boolean NOT NULL,
  xray                 boolean NOT NULL,
  special              boolean NOT NULL,
  seen                 integer NOT NULL CONSTRAINT opd_daily_group_seen_positive CHECK (seen > 0),
  steps_n              integer NOT NULL,
  step_wait_screen_sec bigint NOT NULL,
  step_screen_sec      bigint NOT NULL,
  step_wait_doctor_sec bigint NOT NULL,
  step_doctor_sec      bigint NOT NULL,
  step_wait_rx_sec     bigint NOT NULL,
  computed_at          timestamptz NOT NULL,
  PRIMARY KEY (visit_date, period, appt, lab, xray, special),
  CONSTRAINT opd_daily_group_steps_n_range CHECK (steps_n BETWEEN 0 AND seen),
  -- each step of a visit is at most 480 min (28800 s)
  CONSTRAINT opd_daily_group_steps_range CHECK (
    step_wait_screen_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_screen_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_wait_doctor_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_doctor_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_wait_rx_sec BETWEEN 0 AND steps_n * 28800::bigint)
);

-- Covered by the table-level grants of db/005 (app SELECT, sync read-write).
ALTER TABLE opd_daily ADD COLUMN groups_at timestamptz;

-- ---------------------------------------------------------------------------
-- Privileges. The default privileges of db/setup.sql granted the app
-- read-write on every new table: take that back, then SELECT only (as
-- opd_daily). The sync role replaces the rows of a day; its DELETE with a
-- WHERE needs SELECT. No UPDATE: rows are never changed in place.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_daily_group FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_daily_group FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_daily_group TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/019_opd_daily_group.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_daily_group FROM bkh_wait_app;
    GRANT SELECT ON opd_daily_group TO bkh_wait_app;
  END IF;
END
$$;
