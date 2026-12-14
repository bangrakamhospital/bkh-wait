-- bkh-wait schema v22: OPD waits by the province's standard query ("Query
-- มาตรฐาน" of สสจ.), shown by the แบบจังหวัด tab (/opd/province).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 023_*.sql.
--
-- Definitions: scripts/lib/hosxp-opd-std.mjs (header) and docs/opd-history.md
-- "แท็บแบบจังหวัด". Unlike db/019 these are NOT our clinics and steps: every
-- ovst row of the day whose main_dep is a kskdepartment code, grouped by
-- main_dep, with the province's times (no limits, negative values kept).
-- Written by scripts/sync-opd.mjs (days before today that have no row yet,
-- at most 2 per run, from the last STD_CATCHUP_DAYS days) and by
-- scripts/backfill-opd.mjs --province-std-only. Nothing is computed here:
-- older days stay empty until they are backfilled (README "Upgrade notes
-- for 022").
--
-- opd_std_day: one row per computed day (also a day without any visit);
--   its computed_at is the day's version marker (like steps_at): the group
--   rows are replaced with it in one transaction, so they are always valid.
--   ovst_visits  COUNT(*) FROM ovst of the day (= the rows read)
--   included     of them, those with a kskdepartment main_dep (the
--                province's visits); = the sum of opd_std_group.visits
-- opd_std_group: one row per day, period, department, appointment and
--   lab / X-ray, only with visits > 0.
--   period       'AM' = vsttime < 12:00:00, else 'PM'
--   dep_code     ovst.main_dep (kskdepartment.depcode)
--   appt         ovst.ovstist = '02' (visit_oapp)
--   lab_xray     a lab_head or xray_head row of the visit (have_lab_xray)
--   offsite      ovst.at_hospital = 'N' (NOT a filter of the province: the
--                tab adds both; kept apart for later pages)
--   visits       visits of the group (the province's count of vn)
--   <m>_n        visits with a value of measure m (NULL = a time missing)
--   <m>_sec      the sum of those values in seconds (may be negative: time
--                of day only, as TIME_TO_SEC); the average is sum / n / 60
--   <m>_neg      of those values, how many are negative (data quality:
--                a step recorded out of order or across midnight)
--   m = screen (waitforscreen), doctor (waitfordoctor), drug (waitfordrug),
--       total (total_alltime), screen_time (timetoscreen) and doctor_time
--       (timetodcotor; both computed by the province's query, not output)
-- The sums add up over days, periods and groups, so any range gives the
-- province's AVG and COUNT exactly.
-- opd_std_department: kskdepartment names (the province's opd_name), as
--   HOSxP held them at the last computation (HOSxP keeps no history).
-- Aggregates only: no HN, VN, names of persons or times of single visits.

CREATE TABLE opd_std_day (
  visit_date   date PRIMARY KEY,
  ovst_visits  integer NOT NULL CONSTRAINT opd_std_day_visits_range CHECK (ovst_visits >= 0),
  included     integer NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL CONSTRAINT opd_std_day_source CHECK (source IN ('sync', 'backfill')),
  CONSTRAINT opd_std_day_included_range CHECK (included BETWEEN 0 AND ovst_visits)
);

CREATE TABLE opd_std_group (
  visit_date  date NOT NULL REFERENCES opd_std_day (visit_date) ON DELETE CASCADE,
  period      text NOT NULL CONSTRAINT opd_std_group_period CHECK (period IN ('AM', 'PM')),
  dep_code    text NOT NULL CONSTRAINT opd_std_group_dep_code CHECK (dep_code ~ '^[0-9A-Za-z]{1,3}$'),
  appt        boolean NOT NULL,
  lab_xray    boolean NOT NULL,
  offsite     boolean NOT NULL,
  visits      integer NOT NULL CONSTRAINT opd_std_group_visits_positive CHECK (visits > 0),
  screen_n    integer NOT NULL,
  screen_sec  bigint NOT NULL,
  screen_neg  integer NOT NULL,
  doctor_n    integer NOT NULL,
  doctor_sec  bigint NOT NULL,
  doctor_neg  integer NOT NULL,
  drug_n      integer NOT NULL,
  drug_sec    bigint NOT NULL,
  drug_neg    integer NOT NULL,
  total_n     integer NOT NULL,
  total_sec   bigint NOT NULL,
  total_neg   integer NOT NULL,
  screen_time_n    integer NOT NULL,
  screen_time_sec  bigint NOT NULL,
  screen_time_neg  integer NOT NULL,
  doctor_time_n    integer NOT NULL,
  doctor_time_sec  bigint NOT NULL,
  doctor_time_neg  integer NOT NULL,
  PRIMARY KEY (visit_date, period, dep_code, appt, lab_xray, offsite),
  CONSTRAINT opd_std_group_n_range CHECK (
    screen_n BETWEEN 0 AND visits AND doctor_n BETWEEN 0 AND visits AND drug_n BETWEEN 0 AND visits
    AND total_n BETWEEN 0 AND visits AND screen_time_n BETWEEN 0 AND visits AND doctor_time_n BETWEEN 0 AND visits),
  CONSTRAINT opd_std_group_neg_range CHECK (
    screen_neg BETWEEN 0 AND screen_n AND doctor_neg BETWEEN 0 AND doctor_n AND drug_neg BETWEEN 0 AND drug_n
    AND total_neg BETWEEN 0 AND total_n AND screen_time_neg BETWEEN 0 AND screen_time_n
    AND doctor_time_neg BETWEEN 0 AND doctor_time_n),
  -- two times of day differ by less than 86400 s (0 without values)
  CONSTRAINT opd_std_group_sec_range CHECK (
    abs(screen_sec) <= screen_n * 86399::bigint AND abs(doctor_sec) <= doctor_n * 86399::bigint
    AND abs(drug_sec) <= drug_n * 86399::bigint AND abs(total_sec) <= total_n * 86399::bigint
    AND abs(screen_time_sec) <= screen_time_n * 86399::bigint AND abs(doctor_time_sec) <= doctor_time_n * 86399::bigint)
);

CREATE TABLE opd_std_department (
  dep_code    text PRIMARY KEY CONSTRAINT opd_std_department_code CHECK (dep_code ~ '^[0-9A-Za-z]{1,3}$'),
  dep_name    text NOT NULL CONSTRAINT opd_std_department_name CHECK (length(dep_name) BETWEEN 1 AND 200),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- the worker's back-off of the std reads (scripts/sync-opd.mjs), as db/015
ALTER TABLE his_guard DROP CONSTRAINT his_guard_job_valid;
ALTER TABLE his_guard ADD CONSTRAINT his_guard_job_valid CHECK (job IN ('opd', 'opd_routes', 'opd_std'));

-- ---------------------------------------------------------------------------
-- Privileges (as db/019): the default privileges of db/setup.sql granted
-- the app read-write on every new table: take that back, then SELECT only.
-- The sync role replaces the rows of a day (DELETE of opd_std_day cascades;
-- its DELETE with a WHERE needs SELECT) and upserts the names.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_std_day, opd_std_group, opd_std_department FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_std_day, opd_std_group, opd_std_department FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_std_day, opd_std_group TO bkh_wait_sync;
    GRANT SELECT, INSERT, UPDATE ON opd_std_department TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/022_opd_std.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_std_day, opd_std_group, opd_std_department FROM bkh_wait_app;
    GRANT SELECT ON opd_std_day, opd_std_group, opd_std_department TO bkh_wait_app;
  END IF;
END
$$;
