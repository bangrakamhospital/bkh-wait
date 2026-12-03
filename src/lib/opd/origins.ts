import "server-only";

import { isWaitDbConfigured, WaitDbConfigError, withPgTransaction } from "@/lib/db/pg";

import { emptyResult, FINALIZED_ROWS, readMeta, withComputeSlot } from "./history";
import { defaultRequest, parseHistoryParams, resolvePeriod, type HistoryParams } from "./history-range";
import { publishSteps, STEP_COLUMNS } from "./history-stats";
import { SERVICE_STEPS } from "./history-types";
import type { HistoryOrigins, LiveOrigins, OriginAverage } from "./origin-types";
import { SHOWN_BY_CATALOG } from "./shown";
import { roundOrNull } from "./stats";

/**
 * RESTRICTED: OPD figures by origin department inside each exam room, for
 * logged-in staff only (GET /api/opd/origins, /api/opd/history/origins).
 * Aggregates, NOT suppressed. Read ONLY from PostgreSQL (wait.opd_state_origin
 * / opd_daily_origin, db/012). Contract: origin-types.ts; definitions:
 * scripts/lib/hosxp-opd.mjs "Origins" and docs/opd-history.md.
 *
 * Never import this from a page, the board or the central API, never cache
 * a result and never log it.
 *
 * Clinics: the same as the board and the history (shown.ts: not hidden,
 * not merged into another clinic).
 */

interface LiveRow {
  clinic_code: string;
  clinic_name: string;
  origin_code: string;
  origin_name: string;
  screen_waiting: number;
  screen_over180: number;
  screen_longest: number | null;
  doctor_waiting: number;
  doctor_over180: number;
  doctor_longest: number | null;
  seen: number;
  reg_screen_sum: number;
  reg_screen_n: number;
  screen_doctor_sum: number;
  screen_doctor_n: number;
  left_without_doctor: number;
  offsite: number;
}

const average = (sum: number, n: number): OriginAverage => ({ avgMinutes: roundOrNull(n > 0 ? sum / n : null), n });

/**
 * Today's origins (Asia/Bangkok) from the latest successful OPD sync. Rows
 * of another run (the worker was rolled back) or another day are not used.
 * Same clinics and clinic order as the board; origins without any figure
 * (e.g. only stale visits) are left out.
 */
export async function getLiveOrigins(): Promise<LiveOrigins> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  return withPgTransaction(
    async (tx) => {
      const [run] = await tx.query<{ id: number; finished_at: string }>(
        `SELECT id, finished_at FROM sync_run
          WHERE ok AND job = 'opd' ORDER BY finished_at DESC LIMIT 1`,
      );
      const [found] = run
        ? await tx.query(
            `SELECT 1 FROM opd_state_origin
              WHERE sync_run_id = $1 AND visit_date = (now() AT TIME ZONE 'Asia/Bangkok')::date LIMIT 1`,
            [run.id],
          )
        : [];
      if (!found) return { asOf: null, origins: [] };

      const rows = await tx.query<LiveRow>(
        `SELECT o.clinic_code, c.clinic_name, o.origin_code, o.origin_name,
                o.screen_waiting, o.screen_over180, o.screen_longest,
                o.doctor_waiting, o.doctor_over180, o.doctor_longest,
                o.seen, o.reg_screen_sum, o.reg_screen_n, o.screen_doctor_sum, o.screen_doctor_n,
                o.left_without_doctor, o.offsite
           FROM opd_state_origin o
           JOIN opd_state s ON s.clinic_code = o.clinic_code AND s.sync_run_id = o.sync_run_id
           JOIN opd_clinic_catalog c ON c.clinic_code = o.clinic_code
          WHERE o.sync_run_id = $1 AND ${SHOWN_BY_CATALOG}
            AND o.screen_waiting + o.doctor_waiting + o.seen + o.left_without_doctor + o.offsite > 0
          ORDER BY c.sort_order, s.visits_today DESC, o.clinic_code, o.visits DESC, o.origin_code`,
        [run.id],
      );
      return {
        asOf: run.finished_at,
        origins: rows.map((r) => ({
          clinicCode: r.clinic_code,
          clinicName: r.clinic_name,
          originCode: r.origin_code,
          originName: r.origin_name,
          waitingScreen: { count: r.screen_waiting, over180: r.screen_over180, longestMinutes: r.screen_longest },
          waitingDoctor: { count: r.doctor_waiting, over180: r.doctor_over180, longestMinutes: r.doctor_longest },
          seen: r.seen,
          regToScreen: average(r.reg_screen_sum, r.reg_screen_n),
          screenToDoctor: average(r.screen_doctor_sum, r.screen_doctor_n),
          leftWithoutDoctor: r.left_without_doctor,
          offsite: r.offsite,
        })),
      };
    },
    { snapshot: true },
  );
}

type StepColumn = (typeof STEP_COLUMNS)[keyof typeof STEP_COLUMNS];
type HistoryRow = {
  clinic_code: string;
  clinic_name: string;
  origin_code: string;
  origin_name: string;
  seen: number;
  steps_n: number;
} & Record<
  StepColumn,
  number
>;

// Rows that count in the six-line summary (StepsCell in history-stats.ts):
// steps and at least one visit seen. Their origins are valid only when
// origins_at = steps_at (db/012). A day is used when that holds for ALL of
// these rows, so the rooms of a result always cover the same days.
const STEP_ROOMS = `
  room AS (
    SELECT d.visit_date, d.clinic_code, d.clinic_name, nullif(btrim(c.display_name), '') AS display_name,
           coalesce(c.sort_order, 1000) AS sort_order,
           bool_and(coalesce(d.origins_at = d.steps_at, false)) OVER (PARTITION BY d.visit_date) AS complete
    ${FINALIZED_ROWS}
        AND d.steps_at IS NOT NULL AND d.seen > 0
  )`;

/**
 * Origins for the period parameters of /opd/history. Seconds and visits are
 * pooled over the days. Bad parameters give "invalid", no finalized day "empty".
 */
export async function getHistoryOrigins(params: HistoryParams): Promise<HistoryOrigins> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  const parsed = parseHistoryParams(params);
  if (!parsed.ok) return { status: "invalid", message: parsed.message };

  return withComputeSlot(() =>
    withPgTransaction(
      async (tx): Promise<HistoryOrigins> => {
        const { limits } = await readMeta(tx);
        if (!limits) return emptyResult();
        const resolved = resolvePeriod(parsed.request ?? defaultRequest(limits), limits);
        if (!resolved.ok) return { status: "invalid", message: resolved.message };
        const { from, to, label } = resolved.period;

        const [days] = await tx.query<{ with_steps: number; with_origins: number }>(
          `WITH ${STEP_ROOMS}
           SELECT count(DISTINCT visit_date) AS with_steps,
                  count(DISTINCT visit_date) FILTER (WHERE complete) AS with_origins
             FROM room`,
          [from, to],
        );
        // One name per origin: that of its latest day in the period. One per
        // room: its display name, else its name of the latest day used.
        const rows = await tx.query<HistoryRow>(
          `WITH ${STEP_ROOMS},
           used AS (
             SELECT o.*, r.sort_order
               FROM room r
               JOIN opd_daily_origin o ON o.visit_date = r.visit_date AND o.clinic_code = r.clinic_code
              WHERE r.complete
           ),
           name AS (
             SELECT DISTINCT ON (origin_code) origin_code, origin_name
               FROM used ORDER BY origin_code, visit_date DESC, clinic_code
           ),
           room_name AS (
             SELECT DISTINCT ON (clinic_code) clinic_code, coalesce(display_name, clinic_name) AS clinic_name
               FROM room
              WHERE complete
              ORDER BY clinic_code, visit_date DESC
           )
           SELECT u.clinic_code, rn.clinic_name, u.origin_code, n.origin_name,
                  sum(u.seen) AS seen, sum(u.steps_n) AS steps_n,
                  ${Object.values(STEP_COLUMNS)
                    .map((column) => `sum(u.${column}) AS ${column}`)
                    .join(", ")}
             FROM used u
             JOIN name n ON n.origin_code = u.origin_code
             JOIN room_name rn ON rn.clinic_code = u.clinic_code
            GROUP BY u.clinic_code, rn.clinic_name, u.sort_order, u.origin_code, n.origin_name
            ORDER BY u.sort_order, sum(sum(u.seen)) OVER (PARTITION BY u.clinic_code) DESC, u.clinic_code,
                     sum(u.seen) DESC, u.origin_code`,
          [from, to],
        );
        return {
          status: "ok",
          period: { from, to, label },
          daysWithSteps: days.with_steps,
          daysWithOrigins: days.with_origins,
          origins: rows.map((r) => ({
            clinicCode: r.clinic_code,
            clinicName: r.clinic_name,
            originCode: r.origin_code,
            originName: r.origin_name,
            steps: publishSteps({
              n: r.steps_n,
              base: r.seen,
              seconds: SERVICE_STEPS.map(({ key }) => r[STEP_COLUMNS[key]]),
              hidden: false,
            }),
          })),
        };
      },
      { snapshot: true },
    ),
  );
}
