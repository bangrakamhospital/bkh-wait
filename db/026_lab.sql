-- bkh-wait schema v26: lab dashboard (/lab, public, aggregates only).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 027_*.sql.
--
-- Definitions: scripts/lib/hosxp-lab.mjs (header) and README "Lab
-- definitions". Written ONLY by scripts/sync-lab.mjs (days before today) and
-- scripts/backfill-lab.mjs (history), one day per transaction under the
-- advisory lock of scripts/lib/lab-write.mjs. Aggregates only: no HN, VN,
-- AN, order number, name or time of a single order or person.
--
-- lab_day: one row per computed calendar day (also a day without orders);
--   its computed_at is the day's version marker: every other lab_day_* row of
--   the day is replaced with it in the same transaction (ON DELETE CASCADE).
--   heads_read  lab_head rows of order_date = day read (masters included)
--   recv_hours  orders received on their order day, per HOUR(receive_time) 0-23
-- lab_day_volume: per department (OPD / IPD / ER) and lab_head.form_id
--   (0 = none): orders (with >= 1 lab_order row), their lab_order rows
--   (items), how many have a receive time and a confirmed report.
-- lab_day_tat: receive -> report minutes of the orders of the routine forms,
--   per department and test group ('ALL' = every such order): eligible
--   orders, n measured, of them clamped (report up to 60 min "before" the
--   receive, counted 0), dropped (out of range, not in n), and the histogram
--   of whole minutes (minutes[i] occurs counts[i] times; sum(counts) = n,
--   checked by the writer). Medians and "% within target" of any range come
--   from the summed histograms.
-- lab_day_item: per department and lab_items_code: items, resulted (result
--   not empty), abnormal_result = 'Y', critical_result = 'Y'.
-- lab_day_abort: cancelled orders (lab_head_abort) by DATE(abort_datetime) =
--   day, per lab_abort_type_id (0 = none).
-- lab_day_reason: duplicate-order reasons (lab_head_reason) of the day's
--   orders per lab_head_reason_type_id: distinct orders and reason rows.
-- lab_day_income: opitemrece income '07' of rxdate = day, per inpatient (an
--   <> '') and pttype.hipdata_code ('' = none): rows and sum(sum_price).
-- lab_label: names of the codes (kind item / form / abort / reason) as HOSxP
--   held them at the last computation (HOSxP keeps no history).

CREATE TABLE lab_day (
  day          date PRIMARY KEY,
  heads_read   integer NOT NULL CONSTRAINT lab_day_heads_nonneg CHECK (heads_read >= 0),
  recv_hours   integer[] NOT NULL CONSTRAINT lab_day_recv_hours CHECK (cardinality(recv_hours) = 24 AND 0 <= ALL (recv_hours)),
  computed_at  timestamptz NOT NULL DEFAULT now(),
  source       text NOT NULL CONSTRAINT lab_day_source CHECK (source IN ('sync', 'backfill'))
);

CREATE TABLE lab_day_volume (
  day        date NOT NULL REFERENCES lab_day (day) ON DELETE CASCADE,
  dept       text NOT NULL CONSTRAINT lab_day_volume_dept CHECK (dept IN ('OPD', 'IPD', 'ER')),
  form_id    integer NOT NULL CONSTRAINT lab_day_volume_form CHECK (form_id >= 0),
  orders     integer NOT NULL CONSTRAINT lab_day_volume_orders CHECK (orders > 0),
  items      integer NOT NULL,
  received   integer NOT NULL,
  confirmed  integer NOT NULL,
  PRIMARY KEY (day, dept, form_id),
  CONSTRAINT lab_day_volume_counts CHECK (items >= orders AND received BETWEEN 0 AND orders AND confirmed BETWEEN 0 AND orders)
);

CREATE TABLE lab_day_tat (
  day         date NOT NULL REFERENCES lab_day (day) ON DELETE CASCADE,
  dept        text NOT NULL CONSTRAINT lab_day_tat_dept CHECK (dept IN ('OPD', 'IPD', 'ER')),
  test_group  text NOT NULL CONSTRAINT lab_day_tat_group CHECK (test_group ~ '^[A-Z][A-Z_]{1,15}$'),
  eligible    integer NOT NULL CONSTRAINT lab_day_tat_eligible CHECK (eligible > 0),
  n           integer NOT NULL,
  clamped     integer NOT NULL,
  dropped     integer NOT NULL,
  minutes     integer[] NOT NULL,
  counts      integer[] NOT NULL,
  PRIMARY KEY (day, dept, test_group),
  CONSTRAINT lab_day_tat_counts CHECK (n >= 0 AND dropped >= 0 AND n + dropped <= eligible AND clamped BETWEEN 0 AND n),
  -- whole minutes 0..1440 (24 h), each with a positive count
  CONSTRAINT lab_day_tat_hist CHECK (
    cardinality(minutes) = cardinality(counts) AND cardinality(minutes) <= n
    AND 0 <= ALL (minutes) AND 1440 >= ALL (minutes) AND 0 < ALL (counts))
);

CREATE TABLE lab_day_item (
  day        date NOT NULL REFERENCES lab_day (day) ON DELETE CASCADE,
  dept       text NOT NULL CONSTRAINT lab_day_item_dept CHECK (dept IN ('OPD', 'IPD', 'ER')),
  item_code  integer NOT NULL,
  items      integer NOT NULL CONSTRAINT lab_day_item_items CHECK (items > 0),
  resulted   integer NOT NULL,
  abnormal   integer NOT NULL,
  critical   integer NOT NULL,
  PRIMARY KEY (day, dept, item_code),
  CONSTRAINT lab_day_item_counts CHECK (
    resulted BETWEEN 0 AND items AND abnormal BETWEEN 0 AND items AND critical BETWEEN 0 AND items)
);

CREATE TABLE lab_day_abort (
  day         date NOT NULL REFERENCES lab_day (day) ON DELETE CASCADE,
  abort_type  integer NOT NULL CONSTRAINT lab_day_abort_type CHECK (abort_type >= 0),
  orders      integer NOT NULL CONSTRAINT lab_day_abort_orders CHECK (orders > 0),
  PRIMARY KEY (day, abort_type)
);

CREATE TABLE lab_day_reason (
  day          date NOT NULL REFERENCES lab_day (day) ON DELETE CASCADE,
  reason_type  integer NOT NULL,
  orders       integer NOT NULL,
  items        integer NOT NULL,
  PRIMARY KEY (day, reason_type),
  CONSTRAINT lab_day_reason_counts CHECK (orders > 0 AND items >= orders)
);

CREATE TABLE lab_day_income (
  day      date NOT NULL REFERENCES lab_day (day) ON DELETE CASCADE,
  ipd      boolean NOT NULL,
  hipdata  text NOT NULL CONSTRAINT lab_day_income_hipdata CHECK (length(hipdata) <= 10),
  items    integer NOT NULL CONSTRAINT lab_day_income_items CHECK (items > 0),
  amount   numeric(14, 2) NOT NULL,
  PRIMARY KEY (day, ipd, hipdata)
);

CREATE TABLE lab_label (
  kind        text NOT NULL CONSTRAINT lab_label_kind CHECK (kind IN ('item', 'form', 'abort', 'reason')),
  code        integer NOT NULL,
  name        text NOT NULL CONSTRAINT lab_label_name CHECK (length(name) BETWEEN 1 AND 200),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, code)
);

-- the HOSxP guard of the lab worker (scripts/sync-lab.mjs), as db/015 / db/022
ALTER TABLE his_guard DROP CONSTRAINT his_guard_job_valid;
ALTER TABLE his_guard ADD CONSTRAINT his_guard_job_valid CHECK (job IN ('opd', 'opd_routes', 'opd_std', 'lab'));

-- ---------------------------------------------------------------------------
-- Privileges (as db/022): the default privileges of db/setup.sql granted the
-- app read-write on every new table: take that back, then SELECT only. The
-- sync role replaces the rows of a day (DELETE of lab_day cascades; DELETE
-- with a WHERE needs SELECT) and upserts the names.
-- ---------------------------------------------------------------------------
REVOKE ALL ON lab_day, lab_day_volume, lab_day_tat, lab_day_item, lab_day_abort, lab_day_reason, lab_day_income, lab_label FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON lab_day, lab_day_volume, lab_day_tat, lab_day_item, lab_day_abort, lab_day_reason, lab_day_income, lab_label FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON lab_day, lab_day_volume, lab_day_tat, lab_day_item, lab_day_abort, lab_day_reason, lab_day_income TO bkh_wait_sync;
    GRANT SELECT, INSERT, UPDATE ON lab_label TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/026_lab.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON lab_day, lab_day_volume, lab_day_tat, lab_day_item, lab_day_abort, lab_day_reason, lab_day_income, lab_label FROM bkh_wait_app;
    GRANT SELECT ON lab_day, lab_day_volume, lab_day_tat, lab_day_item, lab_day_abort, lab_day_reason, lab_day_income, lab_label TO bkh_wait_app;
  ELSE
    RAISE WARNING 'role bkh_wait_app does not exist: re-run the GRANTs of db/026_lab.sql once it does';
  END IF;
END
$$;
