-- bkh-wait schema v27: lab quality (IQC / EQA), keyed in by the lab staff at
-- /lab/entry and shown on /lab ?tab=quality. Applied by scripts/db-migrate.mjs
-- (owner account, search_path = wait, one transaction). Never edit after it
-- was applied: add 028_*.sql.
--
-- HOSxP holds no IQC / EQA data: nothing here is synced. Written ONLY by the
-- web app (src/lib/lab/quality-store.ts) for a signed-in admin or a staff
-- member listed in lab_editor; every insert / update / delete appends one
-- row to the append-only audit_log (db/001) in the same transaction
-- (entity = table name, action 'lab_quality.<table>.<insert|update|delete>',
-- detail { old, new }). Formulas: src/lib/lab/quality.ts and README
-- "Lab quality (IQC / EQA)". No patient data of any kind.
--
-- lab_qc_test      test master: code, name, unit, section (งาน), TEa % (total
--                  allowable error), active, sort. Rows are never deleted
--                  (IQC rows refer to them): set active = false.
-- lab_iqc_month    one row per test x QC level (1-3) x month (first day of
--                  the month): target mean / SD, observed mean / SD, runs and
--                  rejected runs, optional Westgard violation counts and an
--                  optional bias % (else computed from target vs observed).
-- lab_eqa_program  EQA programme master (เคมีคลินิก, โลหิตวิทยา, ...): default
--                  provider and the thresholds of the round status:
--                  % acceptable >= target_pct pass, >= warn_pct warn, else fail.
-- lab_eqa_round    one EQA round of a programme: provider, round label and
--                  date, analytes and acceptable analytes, score / remark.
--                  The status is derived when read (thresholds may change).
-- lab_editor       principals (session username: "sso:<sub>" or a WAIT_USERS
--                  name) allowed to key in IQC / EQA besides the admins.
--                  Granted / revoked by an admin at /lab/entry?tab=editors.
--
-- Seeds: generic common tests only, TEa from public CLIA (2024) acceptance
-- limits (converted to % at a typical level where CLIA gives an absolute
-- limit), and generic programme names. Not hospital data; edit freely.

CREATE TABLE lab_qc_test (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CONSTRAINT lab_qc_test_code CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,19}$'),
  name        text NOT NULL CONSTRAINT lab_qc_test_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  unit        text NOT NULL DEFAULT '' CONSTRAINT lab_qc_test_unit CHECK (char_length(unit) <= 30),
  section     text NOT NULL DEFAULT '' CONSTRAINT lab_qc_test_section CHECK (char_length(section) <= 60),
  tea_pct     numeric(6, 2) NOT NULL CONSTRAINT lab_qc_test_tea CHECK (tea_pct > 0 AND tea_pct <= 100),
  active      boolean NOT NULL DEFAULT true,
  sort        integer NOT NULL DEFAULT 0 CONSTRAINT lab_qc_test_sort CHECK (sort BETWEEN 0 AND 9999),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT 'system'
);

CREATE TABLE lab_iqc_month (
  test_id          integer NOT NULL REFERENCES lab_qc_test (id),
  level            smallint NOT NULL CONSTRAINT lab_iqc_level CHECK (level BETWEEN 1 AND 3),
  month            date NOT NULL CONSTRAINT lab_iqc_month_first CHECK (extract(day FROM month) = 1),
  target_mean      numeric(14, 4) NOT NULL CONSTRAINT lab_iqc_target_mean CHECK (target_mean >= 0),
  target_sd        numeric(14, 4) CONSTRAINT lab_iqc_target_sd CHECK (target_sd > 0),
  obs_mean         numeric(14, 4) NOT NULL CONSTRAINT lab_iqc_obs_mean CHECK (obs_mean >= 0),
  obs_sd           numeric(14, 4) NOT NULL CONSTRAINT lab_iqc_obs_sd CHECK (obs_sd > 0),
  n_runs           integer NOT NULL CONSTRAINT lab_iqc_runs CHECK (n_runs BETWEEN 1 AND 100000),
  n_rejected       integer NOT NULL,
  v_1_3s           integer CONSTRAINT lab_iqc_v13s CHECK (v_1_3s >= 0),
  v_2_2s           integer CONSTRAINT lab_iqc_v22s CHECK (v_2_2s >= 0),
  v_r_4s           integer CONSTRAINT lab_iqc_vr4s CHECK (v_r_4s >= 0),
  v_4_1s           integer CONSTRAINT lab_iqc_v41s CHECK (v_4_1s >= 0),
  v_10x            integer CONSTRAINT lab_iqc_v10x CHECK (v_10x >= 0),
  bias_pct         numeric(8, 2) CONSTRAINT lab_iqc_bias CHECK (bias_pct BETWEEN -1000 AND 1000),
  note             text NOT NULL DEFAULT '' CONSTRAINT lab_iqc_note CHECK (char_length(note) <= 500),
  entered_by       text NOT NULL CONSTRAINT lab_iqc_entered_by CHECK (char_length(entered_by) BETWEEN 1 AND 300),
  entered_by_name  text NOT NULL DEFAULT '' CONSTRAINT lab_iqc_entered_by_name CHECK (char_length(entered_by_name) <= 200),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (test_id, level, month),
  CONSTRAINT lab_iqc_rejected CHECK (n_rejected BETWEEN 0 AND n_runs)
);

CREATE INDEX lab_iqc_month_month_idx ON lab_iqc_month (month);

CREATE TABLE lab_eqa_program (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL UNIQUE CONSTRAINT lab_eqa_program_name CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  provider    text NOT NULL DEFAULT '' CONSTRAINT lab_eqa_program_provider CHECK (char_length(provider) <= 100),
  target_pct  numeric(5, 2) NOT NULL DEFAULT 95 CONSTRAINT lab_eqa_program_target CHECK (target_pct > 0 AND target_pct <= 100),
  warn_pct    numeric(5, 2) NOT NULL DEFAULT 80 CONSTRAINT lab_eqa_program_warn CHECK (warn_pct > 0 AND warn_pct <= 100),
  active      boolean NOT NULL DEFAULT true,
  sort        integer NOT NULL DEFAULT 0 CONSTRAINT lab_eqa_program_sort CHECK (sort BETWEEN 0 AND 9999),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL DEFAULT 'system',
  CONSTRAINT lab_eqa_program_thresholds CHECK (warn_pct <= target_pct)
);

CREATE TABLE lab_eqa_round (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  program_id       integer NOT NULL REFERENCES lab_eqa_program (id),
  provider         text NOT NULL DEFAULT '' CONSTRAINT lab_eqa_round_provider CHECK (char_length(provider) <= 100),
  round_label      text NOT NULL CONSTRAINT lab_eqa_round_label CHECK (char_length(btrim(round_label)) BETWEEN 1 AND 40),
  round_date       date NOT NULL CONSTRAINT lab_eqa_round_date CHECK (round_date >= DATE '2000-01-01'),
  n_analytes       integer NOT NULL CONSTRAINT lab_eqa_round_analytes CHECK (n_analytes BETWEEN 1 AND 10000),
  n_acceptable     integer NOT NULL,
  score            text NOT NULL DEFAULT '' CONSTRAINT lab_eqa_round_score CHECK (char_length(score) <= 60),
  remark           text NOT NULL DEFAULT '' CONSTRAINT lab_eqa_round_remark CHECK (char_length(remark) <= 500),
  entered_by       text NOT NULL CONSTRAINT lab_eqa_round_entered_by CHECK (char_length(entered_by) BETWEEN 1 AND 300),
  entered_by_name  text NOT NULL DEFAULT '' CONSTRAINT lab_eqa_round_entered_by_name CHECK (char_length(entered_by_name) <= 200),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_eqa_round_acceptable CHECK (n_acceptable BETWEEN 0 AND n_analytes),
  CONSTRAINT lab_eqa_round_unique UNIQUE (program_id, round_date, round_label)
);

CREATE INDEX lab_eqa_round_date_idx ON lab_eqa_round (round_date);

CREATE TABLE lab_editor (
  principal        text PRIMARY KEY CONSTRAINT lab_editor_principal CHECK (char_length(principal) BETWEEN 1 AND 300),
  name             text NOT NULL DEFAULT '' CONSTRAINT lab_editor_name CHECK (char_length(name) <= 200),
  granted_by       text NOT NULL,
  granted_by_name  text NOT NULL DEFAULT '',
  granted_at       timestamptz NOT NULL DEFAULT now()
);

-- Generic seeds (see the header). TEa: CLIA 2024 acceptance limits; Sodium
-- (+/-4 mmol/L at 140) and Potassium (+/-0.3 mmol/L at 4.0) as % of that level.
INSERT INTO lab_qc_test (code, name, unit, section, tea_pct, sort) VALUES
  ('GLU',  'Glucose',     'mg/dL',   'เคมีคลินิก', 8,    10),
  ('CREA', 'Creatinine',  'mg/dL',   'เคมีคลินิก', 10,   20),
  ('NA',   'Sodium',      'mmol/L',  'เคมีคลินิก', 2.9,  30),
  ('K',    'Potassium',   'mmol/L',  'เคมีคลินิก', 7.5,  40),
  ('CHOL', 'Cholesterol', 'mg/dL',   'เคมีคลินิก', 10,   50),
  ('ALT',  'ALT',         'U/L',     'เคมีคลินิก', 15,   60),
  ('HBA1C','HbA1c',       '%',       'เคมีคลินิก', 8,    70),
  ('HB',   'Hemoglobin',  'g/dL',    'โลหิตวิทยา', 4,    80),
  ('WBC',  'WBC',         '10^3/uL', 'โลหิตวิทยา', 10,   90),
  ('PLT',  'Platelet',    '10^3/uL', 'โลหิตวิทยา', 25,  100);

INSERT INTO lab_eqa_program (name, sort) VALUES
  ('เคมีคลินิก', 10),
  ('โลหิตวิทยา', 20),
  ('ภูมิคุ้มกันวิทยา', 30),
  ('HbA1c', 40),
  ('จุลทรรศนศาสตร์คลินิก (UA)', 50),
  ('ธนาคารเลือด', 60),
  ('จุลชีววิทยา', 70);

-- ---------------------------------------------------------------------------
-- Privileges (least privilege). db/setup.sql's default privileges granted the
-- app read-write on every new table: take that back, then grant exactly what
-- the web app does. Masters (tests, programmes) are never deleted (rows are
-- referenced; deactivate instead): no DELETE. IQC rows, EQA rounds and editor
-- grants may be removed (audited). The sync role needs nothing here.
-- audit_log keeps the INSERT of db/setup.sql (append-only by trigger).
-- ---------------------------------------------------------------------------
REVOKE ALL ON lab_qc_test, lab_iqc_month, lab_eqa_program, lab_eqa_round, lab_editor FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON lab_qc_test, lab_iqc_month, lab_eqa_program, lab_eqa_round, lab_editor FROM bkh_wait_app;
    GRANT SELECT, INSERT, UPDATE ON lab_qc_test, lab_eqa_program TO bkh_wait_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON lab_iqc_month, lab_eqa_round, lab_editor TO bkh_wait_app;
  ELSE
    RAISE WARNING 'role bkh_wait_app does not exist: re-run the GRANTs of db/027_lab_quality.sql once it does';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON lab_qc_test, lab_iqc_month, lab_eqa_program, lab_eqa_round, lab_editor FROM bkh_wait_sync;
  END IF;
END
$$;
