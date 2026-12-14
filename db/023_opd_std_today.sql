-- bkh-wait schema v23: today's averages by the province's standard query
-- ("ค่าเฉลี่ยวันนี้" of /opd), provisional until the day is closed.
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 024_*.sql.
--
-- Same query, formulas and columns as db/022 (scripts/lib/hosxp-opd-std.mjs),
-- with one difference (stdVisitToday, header "Today"): drug and total count
-- only visits already closed (ovstost = '99'); screen and doctor count as
-- soon as their times exist. Written by every run of scripts/sync-opd.mjs
-- (under the guard "opd_std"; a failure never fails the board) for HOSxP's
-- today only: the rows of an earlier day are replaced, so these tables hold
-- at most ONE day. Kept apart from opd_std_day / opd_std_group on purpose:
-- the แบบจังหวัด tab and /opd/history read only those (closed days), and
-- the catch-up of the worker (missingStdDays) never sees today.
--
-- opd_std_today_day: the day and its run.
--   ovst_visits  ovst rows of the day read by the run (no COUNT(*) check:
--                new visits arrive between two reads)
--   included     of them, those with a kskdepartment main_dep
--   closed       of the included, those with ovstost = '99'
--   computed_at  when the run read HOSxP
-- opd_std_today_group: as opd_std_group (db/022), for that day.
-- Aggregates only: no HN, VN, names of persons or times of single visits.

CREATE TABLE opd_std_today_day (
  visit_date   date PRIMARY KEY,
  ovst_visits  integer NOT NULL CONSTRAINT opd_std_today_day_visits_range CHECK (ovst_visits >= 0),
  included     integer NOT NULL,
  closed       integer NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opd_std_today_day_included_range CHECK (included BETWEEN 0 AND ovst_visits),
  CONSTRAINT opd_std_today_day_closed_range CHECK (closed BETWEEN 0 AND included)
);

CREATE TABLE opd_std_today_group (
  visit_date  date NOT NULL REFERENCES opd_std_today_day (visit_date) ON DELETE CASCADE,
  period      text NOT NULL CONSTRAINT opd_std_today_group_period CHECK (period IN ('AM', 'PM')),
  dep_code    text NOT NULL CONSTRAINT opd_std_today_group_dep_code CHECK (dep_code ~ '^[0-9A-Za-z]{1,3}$'),
  appt        boolean NOT NULL,
  lab_xray    boolean NOT NULL,
  offsite     boolean NOT NULL,
  visits      integer NOT NULL CONSTRAINT opd_std_today_group_visits_positive CHECK (visits > 0),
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
  CONSTRAINT opd_std_today_group_n_range CHECK (
    screen_n BETWEEN 0 AND visits AND doctor_n BETWEEN 0 AND visits AND drug_n BETWEEN 0 AND visits
    AND total_n BETWEEN 0 AND visits AND screen_time_n BETWEEN 0 AND visits AND doctor_time_n BETWEEN 0 AND visits),
  CONSTRAINT opd_std_today_group_neg_range CHECK (
    screen_neg BETWEEN 0 AND screen_n AND doctor_neg BETWEEN 0 AND doctor_n AND drug_neg BETWEEN 0 AND drug_n
    AND total_neg BETWEEN 0 AND total_n AND screen_time_neg BETWEEN 0 AND screen_time_n
    AND doctor_time_neg BETWEEN 0 AND doctor_time_n),
  CONSTRAINT opd_std_today_group_sec_range CHECK (
    abs(screen_sec) <= screen_n * 86399::bigint AND abs(doctor_sec) <= doctor_n * 86399::bigint
    AND abs(drug_sec) <= drug_n * 86399::bigint AND abs(total_sec) <= total_n * 86399::bigint
    AND abs(screen_time_sec) <= screen_time_n * 86399::bigint AND abs(doctor_time_sec) <= doctor_time_n * 86399::bigint)
);

-- ---------------------------------------------------------------------------
-- Privileges (as db/022): the app reads, the sync role replaces the day.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_std_today_day, opd_std_today_group FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_std_today_day, opd_std_today_group FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_std_today_day, opd_std_today_group TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/023_opd_std_today.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_std_today_day, opd_std_today_group FROM bkh_wait_app;
    GRANT SELECT ON opd_std_today_day, opd_std_today_group TO bkh_wait_app;
  END IF;
END
$$;
