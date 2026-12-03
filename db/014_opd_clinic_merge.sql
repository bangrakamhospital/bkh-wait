-- bkh-wait schema v14: merge a clinic's figures into another clinic.
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 015_*.sql.
--
-- opd_clinic_config.merge_into = '<code>': the OPD worker counts the visits
-- of this clinic as visits of that clinic (scripts/lib/hosxp-opd.mjs), so
-- it writes no rows of its own for it. The web app treats a clinic with
-- merge_into set like a hidden one (src/lib/opd/*): rows of it that were
-- stored before the rule existed, or by an older worker after a rollback,
-- never show as a room of their own, and they are NOT added to the target
-- at read time. visible stays as it was.
--
-- Code from before this migration does not read the column: its worker
-- keeps writing the clinic as its own room and its web app shows it while
-- visible. The web app from this migration on needs the column (the board,
-- history and APIs answer 500 INTERNAL without it): migrate first.
--
-- opd_clinic_config has no foreign key to his_opd_clinic: the rows below
-- also apply to clinics the sync has not seen (yet). An existing
-- display_name / sort_order / visible is kept. Privileges: the table-level
-- grants of db/005 cover the column; the view keeps its grants.

ALTER TABLE opd_clinic_config
  ADD COLUMN merge_into text
    CONSTRAINT opd_clinic_config_merge_into_format CHECK (merge_into ~ '^[0-9A-Za-z]{1,3}$'),
  ADD CONSTRAINT opd_clinic_config_merge_into_other CHECK (merge_into <> clinic_code);

INSERT INTO opd_clinic_config (clinic_code, merge_into, updated_by)
VALUES ('017', '001', 'db/014'),
       ('019', '001', 'db/014')
ON CONFLICT (clinic_code) DO UPDATE
   SET merge_into = EXCLUDED.merge_into, updated_by = EXCLUDED.updated_by, updated_at = now();

-- Same columns as db/005, merge_into appended.
CREATE OR REPLACE VIEW opd_clinic_catalog AS
SELECT h.clinic_code,
       h.his_name,
       h.active,
       h.visits_28d,
       coalesce(nullif(btrim(c.display_name), ''), h.his_name) AS clinic_name,
       coalesce(c.visible, true)                               AS visible,
       coalesce(c.sort_order, 1000)                            AS sort_order,
       c.merge_into
  FROM his_opd_clinic h
  LEFT JOIN opd_clinic_config c ON c.clinic_code = h.clinic_code;
