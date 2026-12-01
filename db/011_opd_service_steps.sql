-- bkh-wait schema v11: OPD service steps (the hospital's six-line form on
-- /opd/history: five steps + total).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 012_*.sql.
--
--   registration -> screening begin -> screening end -> doctor begin
--   -> doctor end -> drugs handed over
-- Sums of whole seconds over the steps_n visits with all six times, in
-- order, and no step over 480 min; total = the sum of the five steps.
-- Definitions: scripts/lib/hosxp-opd.mjs header "Service steps" and
-- docs/opd-history.md.
--
-- Written ONLY by the OPD sync worker and scripts/backfill-opd.mjs (role
-- bkh_wait_sync). The table-level grants of db/005 cover the new columns,
-- also for bkh_wait_app (SELECT). Aggregates only.
-- steps_at stays NULL (and the sums 0) until the day is finalized. Code
-- from before this migration does not know these columns, so a day that it
-- finalizes (after a rollback) keeps NULL, never the steps of a part of
-- the day. Days finalized before this migration stay NULL until the worker
-- runs with --resteps=N.
-- No CHECK steps_n <= seen: --resteps recounts a finalized day from what
-- HOSxP holds now, which can differ from its frozen seen.

ALTER TABLE opd_daily
  -- visits that qualify
  ADD COLUMN steps_n              integer NOT NULL DEFAULT 0
    CONSTRAINT opd_daily_steps_n_nonneg CHECK (steps_n >= 0),
  ADD COLUMN step_wait_screen_sec bigint NOT NULL DEFAULT 0
    CONSTRAINT opd_daily_step_wait_screen_nonneg CHECK (step_wait_screen_sec >= 0),
  ADD COLUMN step_screen_sec      bigint NOT NULL DEFAULT 0
    CONSTRAINT opd_daily_step_screen_nonneg CHECK (step_screen_sec >= 0),
  ADD COLUMN step_wait_doctor_sec bigint NOT NULL DEFAULT 0
    CONSTRAINT opd_daily_step_wait_doctor_nonneg CHECK (step_wait_doctor_sec >= 0),
  ADD COLUMN step_doctor_sec      bigint NOT NULL DEFAULT 0
    CONSTRAINT opd_daily_step_doctor_nonneg CHECK (step_doctor_sec >= 0),
  ADD COLUMN step_wait_rx_sec     bigint NOT NULL DEFAULT 0
    CONSTRAINT opd_daily_step_wait_rx_nonneg CHECK (step_wait_rx_sec >= 0),
  -- when the step columns were computed (NULL = not computed)
  ADD COLUMN steps_at             timestamptz;
