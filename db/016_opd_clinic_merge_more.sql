-- bkh-wait schema v16: merge clinics 009, 022 and 035 into 001.
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 017_*.sql.
--
-- Same as 017 / 019 in db/014 ("Merge a clinic into another" in the
-- README): these clinics have few patients, so the hospital decided on
-- 2026-12-03 that they are counted in room 001 and have no room of their
-- own on any page. Staff still see them as origins inside 001.
--
-- The rules apply from the next OPD run. Existing rows:
-- * 2025-10-01 .. 2025-11-30 were written by the history backfill on
--   2026-12-03, a few minutes before this decision. They are deleted here
--   (opd_daily, opd_hourly, opd_daily_origin only), so that the backfill
--   writes these two months again with the new rules. Nothing else in this
--   range exists: the live sync never wrote these days.
-- * Later stored days keep their rows. The web app hides the merged
--   clinics' own rows; `sync-opd.mjs --resteps=N` moves their steps and
--   origins into 001 (README "Merge a clinic into another").

INSERT INTO opd_clinic_config (clinic_code, merge_into, updated_by)
VALUES ('009', '001', 'db/016'),
       ('022', '001', 'db/016'),
       ('035', '001', 'db/016')
ON CONFLICT (clinic_code) DO UPDATE
   SET merge_into = EXCLUDED.merge_into, updated_by = EXCLUDED.updated_by, updated_at = now();

DELETE FROM opd_daily_origin WHERE visit_date BETWEEN DATE '2025-10-01' AND DATE '2025-11-30';
DELETE FROM opd_hourly       WHERE visit_date BETWEEN DATE '2025-10-01' AND DATE '2025-11-30';
DELETE FROM opd_daily        WHERE visit_date BETWEEN DATE '2025-10-01' AND DATE '2025-11-30';
