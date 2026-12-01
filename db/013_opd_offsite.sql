-- bkh-wait schema v13: visits marked in HOSxP as served outside the
-- hospital (ovst.at_hospital = 'N').
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 014_*.sql.
--
-- Off-site visits are in no wait, seen or visits figure. They are only
-- counted, as:
--   opd_flow bucket 'offsite'   hospital total of the day (public), so the
--                               buckets still sum to COUNT(*) FROM ovst
--   opd_state_origin.offsite    per exam room and origin department
--                               (RESTRICTED like the rest of the row, db/012)
-- Definitions: scripts/lib/hosxp-opd.mjs header "Off-site".
--
-- Code from before this migration keeps working: it writes neither the
-- bucket nor the column (DEFAULT 0). Its web app does not know the bucket,
-- so it leaves it out of flow.total until an OPD sync of its own version
-- replaces the rows of that day (README "Upgrade notes for 013").
-- Privileges: the table-level grants of db/008 and db/012 cover this.

ALTER TABLE opd_flow
  DROP CONSTRAINT opd_flow_bucket_valid,
  ADD CONSTRAINT opd_flow_bucket_valid CHECK (bucket IN (
    'screening', 'doctor', 'after_doctor', 'lab', 'services',
    'pharmacy', 'done', 'er', 'admit', 'offsite', 'other'));

ALTER TABLE opd_state_origin
  ADD COLUMN offsite integer NOT NULL DEFAULT 0
    CONSTRAINT opd_state_origin_offsite_nonneg CHECK (offsite >= 0);
