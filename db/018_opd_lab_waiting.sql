-- bkh-wait schema v18: OPD waiters waiting for a lab result ("รอผลแลป").
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 019_*.sql.
--
-- A visit waits for a lab result when at least one of its lab orders has
-- items and no confirmed report (not rejected): scripts/lib/hosxp-opd.mjs
-- header "Lab pending". Written ONLY by the OPD sync worker
-- (scripts/sync-opd.mjs, role bkh_wait_sync), live, in the same transaction
-- as the rest of opd_state / opd_waiter.
--
--   opd_state.lab_waiting              of waiting_for_doctor, the visits with
--                                      a pending lab (aggregate, public board)
--   opd_state.longest_screen_wait_lab  the visit with
--                                      longest_screen_wait_minutes has a
--                                      pending lab (on a tie: any of them);
--                                      NULL when that is NULL
--   opd_waiter.lab_pending_since       RESTRICTED like the rest of the row:
--                                      earliest order time of the visit's
--                                      pending lab orders (NULL: none pending
--                                      or no order time). lab_pending (db/010)
--                                      now follows the same rule.
--
-- All three are nullable without a default: code from before this migration
-- (worker and web app) works with it and leaves them NULL; the new web app
-- shows NULL as "-" (not known). The new worker needs this migration
-- (without it: PG_42703, nothing written), so migrate first.
-- The table grants of db/005 (opd_state: app SELECT, sync SELECT / INSERT /
-- UPDATE / DELETE) and db/010 (opd_waiter: sync INSERT / DELETE only, app
-- none) cover the new columns.
--
-- wait.opd_waiters_for_clinic (db/010) returns one more column,
-- lab_pending_since: its result type changes, so it is dropped and created
-- again (same body otherwise, same audit row), with its privileges. Old
-- code selects its columns by name and keeps working.

ALTER TABLE opd_state
  ADD COLUMN lab_waiting integer,
  ADD COLUMN longest_screen_wait_lab boolean,
  ADD CONSTRAINT opd_state_lab_waiting_range
    CHECK (lab_waiting IS NULL OR lab_waiting BETWEEN 0 AND waiting_for_doctor),
  ADD CONSTRAINT opd_state_longest_screen_lab_valid
    CHECK (longest_screen_wait_lab IS NULL OR longest_screen_wait_minutes IS NOT NULL);

ALTER TABLE opd_waiter
  ADD COLUMN lab_pending_since timestamptz,
  ADD CONSTRAINT opd_waiter_lab_since_pending
    CHECK (lab_pending_since IS NULL OR lab_pending);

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
  lab_pending_since          timestamptz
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
           w.lab_pending, w.xray_ordered, w.lab_pending_since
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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    GRANT EXECUTE ON FUNCTION wait.opd_waiters_for_clinic(text, text) TO bkh_wait_app;
  ELSE
    RAISE WARNING 'role bkh_wait_app does not exist: re-run the GRANT of db/018_opd_lab_waiting.sql once it does';
  END IF;
END
$$;
