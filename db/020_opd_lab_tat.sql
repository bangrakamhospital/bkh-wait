-- bkh-wait schema v20: lab and X-ray turnaround (/opd "รอผลแลป" split,
-- /opd/history "เวลาแลป").
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 021_*.sql.
--
-- Definitions: scripts/lib/hosxp-opd.mjs headers "Lab pending" and "Lab and
-- X-ray turnaround", docs/opd-history.md "เวลาแลป". Aggregates only, except
-- opd_waiter (RESTRICTED like the rest of that row).
--
-- 1. Live (/opd), written ONLY by the OPD sync worker with the rest of
--    opd_state / opd_waiter. Of opd_state.lab_waiting (db/018; since this
--    version in-house lab orders only, without "08 - EXTERNAL LAB" and "LAB
--    รายงานผลเอง"):
--      lab_not_received     no specimen of the pending orders received yet
--      lab_in_lab           received, report not confirmed
--                           (lab_not_received + lab_in_lab = lab_waiting)
--      lab_since_sum / lab_since_n  whole minutes now - earliest pending order
--                           time, summed over the lab_waiting visits with an
--                           order time (mean = sum / n)
--      lab_longest_minutes  their maximum (NULL when lab_since_n = 0)
--    opd_waiter.lab_received_at  earliest receive time of the visit's pending
--                           orders (NULL: none received, or not pending)
--    All nullable without a default: code from before this migration leaves
--    them NULL, the new web app shows NULL as "-". The new worker needs this
--    migration (without it: PG_42703, nothing written), so migrate first.
--    The table grants of db/005 / db/010 cover the new columns.
--    wait.opd_waiters_for_clinic (db/018) returns one more column,
--    lab_received_at: dropped and created again (same body otherwise, same
--    audit row), with its privileges. Old code selects by name.
--
-- 2. History (/opd/history), one row per finalized day, period and
--    appointment (at most 4 a day), for the whole hospital: every visit that
--    is not ER and not off-site (seen by a doctor or not) with an in-house
--    lab order with items (lab_visits) or a non-cancelled X-ray request
--    (xray_visits). Per segment: n measured, the sum of whole seconds, how
--    many took more than 60 / 120 min, and dropped (negative or more than
--    480 min, left out of n). A visit without one of the two times is in
--    neither n nor dropped.
--      collect  MIN order   -> MIN receive  ("รอเจาะ/รอรับสิ่งส่งตรวจ")
--      process  MIN receive -> MAX report   ("แลปดำเนินการ")
--      total    MIN order   -> MAX report   ("รวม สั่ง→ได้ผล")
--      xray     MIN request -> MAX accept   (HOSxP has no X-ray result time)
--    Validity (like groups_at of db/019): written in the transaction that
--    writes the steps of the day, with computed_at = now(), and that
--    transaction sets opd_daily.lab_tat_at = now() = steps_at in every row
--    it writes steps to. Valid ONLY when every opd_daily row of the day has
--    lab_tat_at = steps_at and the rows here have computed_at = that
--    steps_at. Valid without rows: no visit had a lab or X-ray order.
--    Code from before this migration never writes them (a day it finalizes
--    keeps lab_tat_at NULL; its --resteps changes steps_at but not
--    lab_tat_at), so stale rows are never shown. Nothing is computed here
--    (README "Upgrade notes for 020").

ALTER TABLE opd_state
  ADD COLUMN lab_not_received integer,
  ADD COLUMN lab_in_lab integer,
  ADD COLUMN lab_since_sum integer,
  ADD COLUMN lab_since_n integer,
  ADD COLUMN lab_longest_minutes integer,
  -- Either all NULL (old code) or all set. A CHECK passes on NULL, so every
  -- comparison is wrapped in COALESCE(..., false): partly NULL is refused.
  ADD CONSTRAINT opd_state_lab_split CHECK (
    (lab_not_received IS NULL AND lab_in_lab IS NULL)
    OR COALESCE(lab_not_received >= 0 AND lab_in_lab >= 0
        AND lab_not_received + lab_in_lab = lab_waiting, false)),
  ADD CONSTRAINT opd_state_lab_since CHECK (
    (lab_since_sum IS NULL AND lab_since_n IS NULL AND lab_longest_minutes IS NULL)
    OR COALESCE(lab_since_n BETWEEN 0 AND lab_waiting AND lab_since_sum = 0
        AND lab_since_n = 0 AND lab_longest_minutes IS NULL, false)
    OR COALESCE(lab_since_n BETWEEN 1 AND lab_waiting AND lab_since_sum >= 0
        AND lab_longest_minutes >= 0
        AND lab_since_sum <= lab_since_n::bigint * lab_longest_minutes, false));

ALTER TABLE opd_waiter
  ADD COLUMN lab_received_at timestamptz,
  ADD CONSTRAINT opd_waiter_lab_received_pending
    CHECK (lab_received_at IS NULL OR lab_pending);

DROP FUNCTION wait.opd_waiters_for_clinic(text, text);

CREATE FUNCTION wait.opd_waiters_for_clinic(p_clinic text, p_actor text)
RETURNS TABLE (
  clinic_code                text,
  hn                         text,
  queue_no                   integer,
  stage                      text,
  stale                      boolean,
  registered_at              timestamptz,
  screened_at                timestamptz,
  minutes_since_registration integer,
  minutes_since_screening    integer,
  cur_dep                    text,
  cur_dep_name               text,
  lab_pending                boolean,
  xray_ordered               boolean,
  lab_pending_since          timestamptz,
  lab_received_at            timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = wait, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  IF p_clinic IS NULL OR p_clinic !~ '^[0-9A-Za-z]{1,3}$' THEN
    RAISE EXCEPTION 'invalid clinic' USING ERRCODE = '22023';
  END IF;
  IF p_actor IS NULL OR char_length(btrim(p_actor)) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'invalid actor' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
    SELECT w.clinic_code, w.hn, w.queue_no, w.stage, w.stale, w.registered_at, w.screened_at,
           w.minutes_since_registration, w.minutes_since_screening, w.cur_dep, w.cur_dep_name,
           w.lab_pending, w.xray_ordered, w.lab_pending_since, w.lab_received_at
      FROM wait.opd_waiter w
     WHERE w.clinic_code = p_clinic
       AND w.visit_date = (now() AT TIME ZONE 'Asia/Bangkok')::date
     ORDER BY w.stale,
              coalesce(w.minutes_since_screening, w.minutes_since_registration) DESC,
              w.queue_no NULLS LAST;
  GET DIAGNOSTICS n = ROW_COUNT;

  INSERT INTO wait.audit_log (actor, action, entity, entity_id, detail)
  VALUES (btrim(p_actor), 'opd_waiter.view', 'opd_clinic', p_clinic, jsonb_build_object('rows', n));
END;
$$;

-- Functions are executable by PUBLIC by default: only the web app may call it.
REVOKE ALL ON FUNCTION wait.opd_waiters_for_clinic(text, text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- History
-- ---------------------------------------------------------------------------

CREATE TABLE opd_daily_lab (
  visit_date        date NOT NULL,
  period            text NOT NULL CONSTRAINT opd_daily_lab_period CHECK (period IN ('AM', 'PM')),
  appt              boolean NOT NULL,
  lab_visits        integer NOT NULL CONSTRAINT opd_daily_lab_visits_nonneg CHECK (lab_visits >= 0),
  collect_n         integer NOT NULL,
  collect_sec       bigint NOT NULL,
  collect_over60    integer NOT NULL,
  collect_over120   integer NOT NULL,
  collect_dropped   integer NOT NULL,
  process_n         integer NOT NULL,
  process_sec       bigint NOT NULL,
  process_over60    integer NOT NULL,
  process_over120   integer NOT NULL,
  process_dropped   integer NOT NULL,
  total_n           integer NOT NULL,
  total_sec         bigint NOT NULL,
  total_over60      integer NOT NULL,
  total_over120     integer NOT NULL,
  total_dropped     integer NOT NULL,
  xray_visits       integer NOT NULL CONSTRAINT opd_daily_lab_xray_nonneg CHECK (xray_visits >= 0),
  xray_n            integer NOT NULL,
  xray_sec          bigint NOT NULL,
  xray_over60       integer NOT NULL,
  xray_over120      integer NOT NULL,
  xray_dropped      integer NOT NULL,
  computed_at       timestamptz NOT NULL,
  PRIMARY KEY (visit_date, period, appt),
  CONSTRAINT opd_daily_lab_any CHECK (lab_visits > 0 OR xray_visits > 0),
  -- n + dropped <= visits; over120 <= over60 <= n; each value at most 480 min (28800 s)
  CONSTRAINT opd_daily_lab_collect CHECK (
    collect_n >= 0 AND collect_dropped >= 0 AND collect_n + collect_dropped <= lab_visits
    AND collect_over120 BETWEEN 0 AND collect_over60 AND collect_over60 <= collect_n
    AND collect_sec BETWEEN 0 AND collect_n * 28800::bigint),
  CONSTRAINT opd_daily_lab_process CHECK (
    process_n >= 0 AND process_dropped >= 0 AND process_n + process_dropped <= lab_visits
    AND process_over120 BETWEEN 0 AND process_over60 AND process_over60 <= process_n
    AND process_sec BETWEEN 0 AND process_n * 28800::bigint),
  CONSTRAINT opd_daily_lab_total CHECK (
    total_n >= 0 AND total_dropped >= 0 AND total_n + total_dropped <= lab_visits
    AND total_over120 BETWEEN 0 AND total_over60 AND total_over60 <= total_n
    AND total_sec BETWEEN 0 AND total_n * 28800::bigint),
  CONSTRAINT opd_daily_lab_xray CHECK (
    xray_n >= 0 AND xray_dropped >= 0 AND xray_n + xray_dropped <= xray_visits
    AND xray_over120 BETWEEN 0 AND xray_over60 AND xray_over60 <= xray_n
    AND xray_sec BETWEEN 0 AND xray_n * 28800::bigint)
);

-- Covered by the table-level grants of db/005 (app SELECT, sync read-write).
ALTER TABLE opd_daily ADD COLUMN lab_tat_at timestamptz;

-- ---------------------------------------------------------------------------
-- Privileges. As db/019: the default privileges of db/setup.sql granted the
-- app read-write on every new table, so take that back, then SELECT only.
-- The sync role replaces the rows of a day (DELETE with a WHERE needs
-- SELECT). No UPDATE: rows are never changed in place.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_daily_lab FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_daily_lab FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_daily_lab TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/020_opd_lab_tat.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_daily_lab FROM bkh_wait_app;
    GRANT SELECT ON opd_daily_lab TO bkh_wait_app;
    GRANT EXECUTE ON FUNCTION wait.opd_waiters_for_clinic(text, text) TO bkh_wait_app;
  ELSE
    RAISE WARNING 'role bkh_wait_app does not exist: re-run the GRANTs of db/020_opd_lab_tat.sql once it does';
  END IF;
END
$$;
