-- bkh-wait schema v17: total service time of the visits WITHOUT a lab order
-- (/opd/history "รวม (ไม่มีแลป)", next to the total of db/011).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 018_*.sql.
--
-- Of the steps_n visits of a row (db/011: all six times, in order, no step
-- over 480 min), those that have no lab_head row with their vn:
--   steps_nolab_n          their number (<= steps_n of the same count)
--   steps_nolab_total_sec  the sum of their totals (registration -> drugs),
--                          whole seconds
--   steps_nolab_at         when they were computed. They are valid ONLY when
--                          steps_nolab_at = steps_at (both now() of the
--                          transaction that wrote the steps), like
--                          origins_at of db/012. NULL: not computed.
-- Definitions: scripts/lib/hosxp-opd.mjs header "Service steps" and
-- docs/opd-history.md.
--
-- Written ONLY by the OPD sync worker and scripts/backfill-opd.mjs (role
-- bkh_wait_sync), with the steps of db/011: when a day is finalized, by
-- --resteps, by the backfill, and by `backfill-opd.mjs --steps-only` for
-- days that are already stored. The table-level grants of db/005 cover the
-- new columns (bkh_wait_app: SELECT). Aggregates only.
--
-- All three stay NULL for every existing row (nothing is computed here) and
-- for open days. Code from before this migration never writes them: a day
-- that it finalizes keeps NULL, and its --resteps changes steps_at but not
-- steps_nolab_at, so the old values no longer count. No CHECK
-- steps_nolab_n <= steps_n: that older --resteps may lower steps_n under a
-- stale steps_nolab_n, and must not fail.

ALTER TABLE opd_daily
  ADD COLUMN steps_nolab_n         integer
    CONSTRAINT opd_daily_steps_nolab_n_nonneg CHECK (steps_nolab_n >= 0),
  ADD COLUMN steps_nolab_total_sec bigint
    CONSTRAINT opd_daily_steps_nolab_total_nonneg CHECK (steps_nolab_total_sec >= 0),
  ADD COLUMN steps_nolab_at        timestamptz,
  ADD CONSTRAINT opd_daily_steps_nolab_both
    CHECK ((steps_nolab_n IS NULL) = (steps_nolab_total_sec IS NULL));
