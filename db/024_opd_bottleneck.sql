-- bkh-wait schema v24: bottleneck of today ("คอขวดวันนี้" of /opd).
-- Applied by scripts/db-migrate.mjs (owner account, search_path = wait,
-- one transaction). Never edit after it was applied: add 025_*.sql.
--
-- Written by every run of scripts/sync-opd.mjs from what the run already
-- read (no extra HOSxP query): today's visits of the board joined in memory
-- with today's rows of the province's standard query (db/023). Definitions:
-- scripts/lib/opd-bottleneck.mjs (header) and docs/opd-history.md
-- "คอขวดวันนี้". Today only: the rows of an earlier day are replaced, so the
-- tables hold at most ONE day. Not written when the standard query of the
-- run failed (guard "opd_std" backs off): the page then shows the last run
-- with its time.
--
-- opd_bottleneck_day: the day and its run.
--   now_at       HOSxP's clock of the run (the "now" of every age / last hour)
--   visits       visits of the board (not ER, not off-site, with a registration time)
--   joined       of them, those with a row of the standard query (the others
--                arrived between the two reads: live figures only)
-- opd_bottleneck_stage: per scope (dep_code '' = the hospital, else
--   ovst.main_dep = the province's department) and stage, the figures of
--   STAGE_FIELDS (opd-bottleneck.mjs). target_min = the stage's target used
--   for wip_over / done_over (the web app reads it from here).
-- opd_bottleneck_hourly: hospital only, per stage and hour (0-23, Bangkok).
-- Aggregates only: no HN, VN, names or times of single visits. Small
-- department cells are suppressed by the web app (src/lib/opd/bottleneck-stats.ts).

CREATE TABLE opd_bottleneck_day (
  visit_date   date PRIMARY KEY,
  now_at       timestamptz NOT NULL,
  visits       integer NOT NULL CONSTRAINT opd_bottleneck_day_visits_range CHECK (visits >= 0),
  joined       integer NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opd_bottleneck_day_joined_range CHECK (joined BETWEEN 0 AND visits)
);

CREATE TABLE opd_bottleneck_stage (
  visit_date   date NOT NULL REFERENCES opd_bottleneck_day (visit_date) ON DELETE CASCADE,
  dep_code     text NOT NULL CONSTRAINT opd_bottleneck_stage_dep_code CHECK (dep_code = '' OR dep_code ~ '^[0-9A-Za-z]{1,3}$'),
  stage        text NOT NULL CONSTRAINT opd_bottleneck_stage_stage
                 CHECK (stage IN ('screen', 'doctor', 'exam', 'post', 'lab', 'drug', 'total')),
  target_min   integer NOT NULL CONSTRAINT opd_bottleneck_stage_target CHECK (target_min BETWEEN 1 AND 1440),
  wip          integer NOT NULL CONSTRAINT opd_bottleneck_stage_wip CHECK (wip >= 0),
  wip_over     integer NOT NULL,
  wip_age_p50  integer,
  wip_age_p90  integer,
  wip_age_max  integer,
  wip_1h_ago   integer NOT NULL CONSTRAINT opd_bottleneck_stage_wip_1h CHECK (wip_1h_ago >= 0),
  in_1h        integer NOT NULL CONSTRAINT opd_bottleneck_stage_in_1h CHECK (in_1h >= 0),
  out_1h       integer NOT NULL CONSTRAINT opd_bottleneck_stage_out_1h CHECK (out_1h >= 0),
  done_n       integer NOT NULL CONSTRAINT opd_bottleneck_stage_done_n CHECK (done_n >= 0),
  done_sec     bigint NOT NULL,
  done_neg     integer NOT NULL,
  done_p50     numeric(7, 1),
  done_p90     numeric(7, 1),
  done_over    integer NOT NULL,
  done_1h_n    integer NOT NULL,
  done_1h_p50  numeric(7, 1),
  PRIMARY KEY (visit_date, dep_code, stage),
  CONSTRAINT opd_bottleneck_stage_wip_over_range CHECK (wip_over BETWEEN 0 AND wip),
  CONSTRAINT opd_bottleneck_stage_ages CHECK (
    (wip_age_p50 IS NULL OR wip_age_p50 >= 0) AND (wip_age_p90 IS NULL OR wip_age_p90 >= 0)
    AND (wip_age_max IS NULL OR wip_age_max >= 0)),
  CONSTRAINT opd_bottleneck_stage_done_range CHECK (
    done_neg BETWEEN 0 AND done_n AND done_over BETWEEN 0 AND done_n AND done_1h_n BETWEEN 0 AND done_n
    AND abs(done_sec) <= done_n * 86399::bigint)
);

CREATE TABLE opd_bottleneck_hourly (
  visit_date  date NOT NULL REFERENCES opd_bottleneck_day (visit_date) ON DELETE CASCADE,
  stage       text NOT NULL CONSTRAINT opd_bottleneck_hourly_stage
                CHECK (stage IN ('screen', 'doctor', 'exam', 'post', 'lab', 'drug', 'total')),
  hour        smallint NOT NULL CONSTRAINT opd_bottleneck_hourly_hour CHECK (hour BETWEEN 0 AND 23),
  in_n        integer NOT NULL CONSTRAINT opd_bottleneck_hourly_in CHECK (in_n >= 0),
  out_n       integer NOT NULL CONSTRAINT opd_bottleneck_hourly_out CHECK (out_n >= 0),
  wip_end     integer NOT NULL CONSTRAINT opd_bottleneck_hourly_wip CHECK (wip_end >= 0),
  done_n      integer NOT NULL CONSTRAINT opd_bottleneck_hourly_done_n CHECK (done_n >= 0),
  done_sec    bigint NOT NULL,
  done_p50    numeric(7, 1),
  done_over   integer NOT NULL,
  PRIMARY KEY (visit_date, stage, hour),
  CONSTRAINT opd_bottleneck_hourly_done_range CHECK (
    done_over BETWEEN 0 AND done_n AND abs(done_sec) <= done_n * 86399::bigint)
);

-- ---------------------------------------------------------------------------
-- Privileges (as db/023): the app reads, the sync role replaces the day.
-- ---------------------------------------------------------------------------
REVOKE ALL ON opd_bottleneck_day, opd_bottleneck_stage, opd_bottleneck_hourly FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_sync') THEN
    REVOKE ALL ON opd_bottleneck_day, opd_bottleneck_stage, opd_bottleneck_hourly FROM bkh_wait_sync;
    GRANT SELECT, INSERT, DELETE ON opd_bottleneck_day, opd_bottleneck_stage, opd_bottleneck_hourly TO bkh_wait_sync;
  ELSE
    RAISE WARNING 'role bkh_wait_sync does not exist: create it (scripts/db-sync-role.sh), then re-run the GRANTs of db/024_opd_bottleneck.sql';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bkh_wait_app') THEN
    REVOKE ALL ON opd_bottleneck_day, opd_bottleneck_stage, opd_bottleneck_hourly FROM bkh_wait_app;
    GRANT SELECT ON opd_bottleneck_day, opd_bottleneck_stage, opd_bottleneck_hourly TO bkh_wait_app;
  END IF;
END
$$;
