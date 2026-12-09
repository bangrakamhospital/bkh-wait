-- bkh-wait schema v21: per-clinic waiting groups (/opd/history "แยกตามแผนก"
-- and "ภาพรวมทุกแผนก" filtered by ทั้งวัน / เช้า / บ่าย and ทั้งหมด / นัด /
-- นัด + มี LAB/X-RAY/ตรวจพิเศษ / มาเอง / มาเอง + มี LAB/X-RAY/ตรวจพิเศษ).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 022_*.sql.
--
-- The groups of db/019 (opd_daily_group), split by clinic. One row per
-- finalized day, clinic and group; only groups with seen > 0 have a row
-- (at most 32 per clinic and day). Definitions: scripts/lib/hosxp-opd.mjs
-- header "Service steps" (provincial and per-clinic groups) and
-- docs/opd-history.md "ตัวกรองของเวลาตามขั้นตอนบริการ".
--   clinic_code  the clinic of the visit's steps in opd_daily (the doctor
--                exam clinic after the merge rules of db/014): the groups
--                of a clinic add up to the seen visits and the steps of the
--                same count, and its groups with lab = false to its no-lab
--                total (db/017), so no no-lab sums are stored here
--   period / appt / lab / xray / special   as db/019 (the page ORs lab,
--                xray and special into "LX"; they are stored apart)
--   seen, steps_n and the five sums of whole seconds   as db/019
-- Aggregates only: no HN, VN, names or times of single visits.
--
-- Validity (like origins_at of db/012 and groups_at of db/019): the rows of
-- a clinic are written in the transaction that writes its steps
-- (finalizing, --resteps, the backfill, backfill-opd.mjs --steps-only),
-- with computed_at = now(), and that transaction sets
-- opd_daily.clinic_groups_at = now() = steps_at in the row. The web app
-- uses the groups of a day ONLY when every opd_daily row of the day has
-- clinic_groups_at = steps_at, all with the same steps_at, and only rows
-- with computed_at = that steps_at. Valid without rows: nobody was seen at
-- that clinic in that count.
-- Code from before this migration never writes them: a day that it
-- finalizes keeps clinic_groups_at NULL, and its --resteps changes steps_at
-- but not clinic_groups_at, so stale rows are never shown (they stay until
-- the next recompute of the clinic replaces them, or go with the opd_daily
-- row, FK below). Nothing is computed here: every stored day stays without
-- them until it is recomputed (README "Upgrade notes for 021").

CREATE TABLE opd_daily_clinic_group (
  visit_date           date NOT NULL,
  clinic_code          text NOT NULL,
  period               text NOT NULL CONSTRAINT opd_daily_clinic_group_period CHECK (period IN ('AM', 'PM')),
  appt                 boolean NOT NULL,
  lab                  boolean NOT NULL,
  xray                 boolean NOT NULL,
  special              boolean NOT NULL,
  seen                 integer NOT NULL CONSTRAINT opd_daily_clinic_group_seen_positive CHECK (seen > 0),
  steps_n              integer NOT NULL,
  step_wait_screen_sec bigint NOT NULL,
  step_screen_sec      bigint NOT NULL,
  step_wait_doctor_sec bigint NOT NULL,
  step_doctor_sec      bigint NOT NULL,
  step_wait_rx_sec     bigint NOT NULL,
  computed_at          timestamptz NOT NULL,
  PRIMARY KEY (visit_date, clinic_code, period, appt, lab, xray, special),
  -- a room without an opd_daily row has no groups either (as opd_daily_origin)
  CONSTRAINT opd_daily_clinic_group_room_fk FOREIGN KEY (visit_date, clinic_code)
    REFERENCES opd_daily (visit_date, clinic_code) ON DELETE CASCADE,
  CONSTRAINT opd_daily_clinic_group_steps_n_range CHECK (steps_n BETWEEN 0 AND seen),
  -- each step of a visit is at most 480 min (28800 s)
  CONSTRAINT opd_daily_clinic_group_steps_range CHECK (
    step_wait_screen_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_screen_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_wait_doctor_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_doctor_sec BETWEEN 0 AND steps_n * 28800::bigint
    AND step_wait_rx_sec BETWEEN 0 AND steps_n * 28800::bigint)
);

-- Covered by the table-level grants of db/005 (app SELECT, sync read-write).
ALTER TABLE opd_daily ADD COLUMN clinic_groups_at timestamptz;

-- ---------------------------------------------------------------------------
-- Privileges. The default privileges of db/setup.sql granted the app
-- read-write on every new table: take that back, then SELECT only (as
-- opd_daily). The sync role replaces the rows of some clinics of a day; its
-- DELETE with a WHERE needs SELECT. No UPDATE: rows are never changed in
-- place.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_daily_clinic_group FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_daily_clinic_group FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_daily_clinic_group TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/021_opd_daily_clinic_group.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_daily_clinic_group FROM bkh_wait_app;
    GRANT SELECT ON opd_daily_clinic_group TO bkh_wait_app;
  END IF;
END
$$;
