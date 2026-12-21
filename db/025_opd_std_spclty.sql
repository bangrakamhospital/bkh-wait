-- bkh-wait schema v25: OPD waits of the province's standard query grouped by
-- spclty (สาขา), as the provincial dashboard datacenter.plkhealth.go.th/opd-wait
-- (opd_code = 2-digit ovst.spclty, patient_group A1-A4 / W1-W4), shown by the
-- แบบจังหวัด tab (/opd/province, "แบ่งตาม สาขา").
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 026_*.sql.
--
-- Definitions: scripts/lib/hosxp-opd-std.mjs (header "Manual") and
-- docs/opd-history.md "แท็บแบบจังหวัด". The SAME visits and per-visit times
-- as db/022 (one query), grouped by spclty instead of main_dep, with the
-- flags that the two definitions of the tab need kept as dimensions, so
-- the web app computes both from the same rows:
--   ตามคู่มือจังหวัด  admitted = false only, drug_m / total_m, extra test =
--                    lab_xray OR special
--   ตาม query (txt)  every visit, drug / total, extra test = lab_xray
-- Written in the SAME transaction as db/022 (writeStdDay / writeStdToday of
-- scripts/lib/opd-write.mjs) by scripts/sync-opd.mjs and
-- scripts/backfill-opd.mjs --province-std-only. Days computed before this
-- migration have an opd_std_day row but no opd_std_spclty_day row: the
-- worker recomputes the last 7 days by itself, older days need the backfill
-- (README "Upgrade notes for 025").
--
-- opd_std_spclty_day: one row per computed day (deleted with its
--   opd_std_day row, ON DELETE CASCADE).
--   included     visits whose ovst.spclty is a code of the spclty table
--   admitted     of them, those with ovst.an <> '' (left out by the manual)
-- opd_std_spclty_group: one row per day, period, spclty, appt, lab_xray,
--   special, admitted and delivery, only with visits > 0.
--   period       'AM' = vsttime < 12:00:00, else 'PM'
--   spclty       ovst.spclty (spclty.spclty, 2 digits on HOSxP)
--   appt         ovst.ovstist = '02'
--   lab_xray     a lab_head or xray_head row of the visit (as db/022)
--   special      an opitemrece row with income '09' (ASSUMPTION: the
--                manual's "special investigation", the rule of db/019)
--   admitted     ovst.an <> '' (admitted from the visit)
--   delivery     a prscrpt_delivery row of the visit (drug by post / rider)
--   visits, <m>_n, <m>_sec, <m>_neg as db/022, for m = screen, doctor,
--     drug, total, screen_time, doctor_time (the province's query) and
--     drug_m, total_m (the manual: rx_finish = end_doctor when delivery,
--     so drug_m = 0 for those visits; equal to drug / total otherwise)
-- opd_std_spclty: spclty names (the province's opd_name), as HOSxP held
--   them at the last computation.
-- opd_std_today_spclty_day / opd_std_today_spclty_group: the same for
--   today so far (db/023 rules: drug and total of both variants only of
--   closed visits); deleted with opd_std_today_day, so at most one day.
--   closed = included visits with ovstost = '99'.
-- Aggregates only: no HN, VN, names of persons or times of single visits.

CREATE TABLE opd_std_spclty_day (
  visit_date   date PRIMARY KEY REFERENCES opd_std_day (visit_date) ON DELETE CASCADE,
  included     integer NOT NULL CONSTRAINT opd_std_spclty_day_included_range CHECK (included >= 0),
  admitted     integer NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opd_std_spclty_day_admitted_range CHECK (admitted BETWEEN 0 AND included)
);

CREATE TABLE opd_std_spclty_group (
  visit_date  date NOT NULL REFERENCES opd_std_spclty_day (visit_date) ON DELETE CASCADE,
  period      text NOT NULL CONSTRAINT opd_std_spclty_group_period CHECK (period IN ('AM', 'PM')),
  spclty      text NOT NULL CONSTRAINT opd_std_spclty_group_spclty CHECK (spclty ~ '^[0-9A-Za-z]{1,3}$'),
  appt        boolean NOT NULL,
  lab_xray    boolean NOT NULL,
  special     boolean NOT NULL,
  admitted    boolean NOT NULL,
  delivery    boolean NOT NULL,
  visits      integer NOT NULL CONSTRAINT opd_std_spclty_group_visits_positive CHECK (visits > 0),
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
  drug_m_n    integer NOT NULL,
  drug_m_sec  bigint NOT NULL,
  drug_m_neg  integer NOT NULL,
  total_m_n   integer NOT NULL,
  total_m_sec bigint NOT NULL,
  total_m_neg integer NOT NULL,
  PRIMARY KEY (visit_date, period, spclty, appt, lab_xray, special, admitted, delivery),
  CONSTRAINT opd_std_spclty_group_n_range CHECK (
    screen_n BETWEEN 0 AND visits AND doctor_n BETWEEN 0 AND visits AND drug_n BETWEEN 0 AND visits
    AND total_n BETWEEN 0 AND visits AND screen_time_n BETWEEN 0 AND visits AND doctor_time_n BETWEEN 0 AND visits
    AND drug_m_n BETWEEN 0 AND visits AND total_m_n BETWEEN 0 AND visits),
  CONSTRAINT opd_std_spclty_group_neg_range CHECK (
    screen_neg BETWEEN 0 AND screen_n AND doctor_neg BETWEEN 0 AND doctor_n AND drug_neg BETWEEN 0 AND drug_n
    AND total_neg BETWEEN 0 AND total_n AND screen_time_neg BETWEEN 0 AND screen_time_n
    AND doctor_time_neg BETWEEN 0 AND doctor_time_n AND drug_m_neg BETWEEN 0 AND drug_m_n
    AND total_m_neg BETWEEN 0 AND total_m_n),
  -- two times of day differ by less than 86400 s (0 without values)
  CONSTRAINT opd_std_spclty_group_sec_range CHECK (
    abs(screen_sec) <= screen_n * 86399::bigint AND abs(doctor_sec) <= doctor_n * 86399::bigint
    AND abs(drug_sec) <= drug_n * 86399::bigint AND abs(total_sec) <= total_n * 86399::bigint
    AND abs(screen_time_sec) <= screen_time_n * 86399::bigint AND abs(doctor_time_sec) <= doctor_time_n * 86399::bigint
    AND abs(drug_m_sec) <= drug_m_n * 86399::bigint AND abs(total_m_sec) <= total_m_n * 86399::bigint)
);

CREATE TABLE opd_std_spclty (
  spclty      text PRIMARY KEY CONSTRAINT opd_std_spclty_code CHECK (spclty ~ '^[0-9A-Za-z]{1,3}$'),
  name        text NOT NULL CONSTRAINT opd_std_spclty_name CHECK (length(name) BETWEEN 1 AND 200),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE opd_std_today_spclty_day (
  visit_date   date PRIMARY KEY REFERENCES opd_std_today_day (visit_date) ON DELETE CASCADE,
  included     integer NOT NULL CONSTRAINT opd_std_today_spclty_day_included_range CHECK (included >= 0),
  admitted     integer NOT NULL,
  closed       integer NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opd_std_today_spclty_day_admitted_range CHECK (admitted BETWEEN 0 AND included),
  CONSTRAINT opd_std_today_spclty_day_closed_range CHECK (closed BETWEEN 0 AND included)
);

CREATE TABLE opd_std_today_spclty_group (LIKE opd_std_spclty_group INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE opd_std_today_spclty_group
  ADD PRIMARY KEY (visit_date, period, spclty, appt, lab_xray, special, admitted, delivery),
  ADD CONSTRAINT opd_std_today_spclty_group_day FOREIGN KEY (visit_date)
    REFERENCES opd_std_today_spclty_day (visit_date) ON DELETE CASCADE;

-- ---------------------------------------------------------------------------
-- Privileges (as db/022 and db/023): the app reads; the sync role replaces
-- the rows of a day (DELETE of opd_std_day / opd_std_today_day cascades)
-- and upserts the names.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_std_spclty_day, opd_std_spclty_group, opd_std_spclty,
              opd_std_today_spclty_day, opd_std_today_spclty_group FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_std_spclty_day, opd_std_spclty_group, opd_std_spclty,
                  opd_std_today_spclty_day, opd_std_today_spclty_group FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_std_spclty_day, opd_std_spclty_group,
                                    opd_std_today_spclty_day, opd_std_today_spclty_group TO bkh_wait_sync;
    GRANT SELECT, INSERT, UPDATE ON opd_std_spclty TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/025_opd_std_spclty.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_std_spclty_day, opd_std_spclty_group, opd_std_spclty,
                  opd_std_today_spclty_day, opd_std_today_spclty_group FROM bkh_wait_app;
    GRANT SELECT ON opd_std_spclty_day, opd_std_spclty_group, opd_std_spclty,
                    opd_std_today_spclty_day, opd_std_today_spclty_group TO bkh_wait_app;
  END IF;
END
$$;
