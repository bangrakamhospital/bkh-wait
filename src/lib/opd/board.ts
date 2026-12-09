import "server-only";

import { isWaitDbConfigured, WaitDbConfigError, withPgTransaction } from "@/lib/db/pg";
import { ApiError } from "@/lib/http";

import { FLOW_DEFS } from "./flow";
import { SHOWN_BY_CATALOG } from "./shown";
import { mean, median, mergeSorted, percentile, roundOrNull, segment } from "./stats";
import type { ClinicWait, LabWaitDetail, OpdBoard, OpdFlow, OpdHourPoint } from "./types";

export { mean, median, mergeSorted, percentile, segment } from "./stats";

/**
 * OPD "waiting to see a doctor" board, read ONLY from PostgreSQL: the last
 * successful OPD sync (scripts/sync-opd.mjs writes wait.opd_state /
 * opd_hourly / his_opd_clinic / sync_run job 'opd') + opd_clinic_config
 * overrides (view wait.opd_clinic_catalog). HOSxP definitions:
 * scripts/lib/hosxp-opd.mjs; contract: docs/api.md "OPD".
 *
 * - Hidden clinics (opd_clinic_config.visible = false) and merged ones
 *   (merge_into, shown.ts) appear nowhere: not in clinics, hourly or totals.
 * - Medians are exact over any set of clinics: opd_state.wait_minutes keeps
 *   the (anonymous, sorted) waits of each clinic.
 * - stale: between 06:15 and 20:30 Asia/Bangkok the cron runs every 5 min,
 *   so older than STALE_AFTER_MS means it stopped; outside those hours the
 *   last run of the evening is expected — only flagged after 16 h.
 */

export const STALE_AFTER_MS = 15 * 60 * 1000;
const STALE_ANYTIME_MS = 16 * 60 * 60 * 1000;
const BOARD_TTL_MS = 10_000;
const store = globalThis as unknown as {
  __waitOpdBoard?: { at: number; value: Promise<OpdBoard> };
};

/** Minutes of the day in Asia/Bangkok (UTC+7, no DST). */
function bangkokMinutes(ms: number): number {
  const d = new Date(ms + 7 * 3_600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** True when the last OPD sync is older than expected for the time of day. */
export function isOpdStale(asOf: string | null, now = Date.now()): boolean {
  if (!asOf) return true;
  const age = now - new Date(asOf).getTime();
  if (age > STALE_ANYTIME_MS) return true;
  const m = bangkokMinutes(now);
  return m >= 6 * 60 + 15 && m <= 20 * 60 + 30 && age > STALE_AFTER_MS;
}

interface StateRow {
  clinic_code: string;
  clinic_name: string;
  waiting_now: number;
  waiting_for_doctor: number;
  longest_wait_minutes: number;
  seen_today: number;
  visits_today: number;
  seen_last_hour: number;
  doctors_active: number;
  wait_minutes: number[];
  screen_wait_minutes: number[];
  screen_excluded: number;
  rx_wait_minutes: number[];
  rx_excluded: number;
  seen_with_rx: number;
  longest_screen_wait_minutes: number | null;
  /** db/018; NULL from a sync by older code */
  lab_waiting: number | null;
  longest_screen_wait_lab: boolean | null;
  /** db/020; NULL from a sync by older code */
  lab_not_received: number | null;
  lab_in_lab: number | null;
  lab_since_sum: number | null;
  lab_since_n: number | null;
  lab_longest_minutes: number | null;
}

/**
 * The split of "รอผลแลป" over some state rows (db/020): null when any row
 * is from a sync without it. Mean = all minutes / all visits with an order time.
 */
export function labDetailOf(
  rows: readonly Pick<StateRow, "lab_not_received" | "lab_in_lab" | "lab_since_sum" | "lab_since_n" | "lab_longest_minutes">[],
): LabWaitDetail | null {
  if (rows.some((r) => r.lab_not_received === null || r.lab_in_lab === null || r.lab_since_sum === null || r.lab_since_n === null)) {
    return null;
  }
  const n = rows.reduce((s, r) => s + (r.lab_since_n ?? 0), 0);
  const sum = rows.reduce((s, r) => s + (r.lab_since_sum ?? 0), 0);
  const longest = rows.reduce<number | null>(
    (m, r) => (r.lab_longest_minutes === null ? m : Math.max(m ?? 0, r.lab_longest_minutes)),
    null,
  );
  return {
    notReceived: rows.reduce((s, r) => s + (r.lab_not_received ?? 0), 0),
    inLab: rows.reduce((s, r) => s + (r.lab_in_lab ?? 0), 0),
    avgSinceOrderMinutes: n > 0 ? Math.round(sum / n) : null,
    longestSinceOrderMinutes: n > 0 ? longest : null,
  };
}

interface HourRow {
  hour: number;
  arrived: number;
  seen: number;
  wait_sum: number;
  wait_n: number;
  screen_wait_sum: number;
  screen_wait_n: number;
}

/** Rough wait for a patient arriving now (same rule as the worker, docs/api.md). */
export function estimateWait(waitingNow: number, seenLastHour: number): number | null {
  if (seenLastHour <= 0) return null;
  return Math.min(480, Math.ceil((waitingNow * 60) / seenLastHour));
}

async function buildBoard(): Promise<OpdBoard> {
  if (!isWaitDbConfigured()) throw new WaitDbConfigError("wait database is not configured");
  return withPgTransaction(
    async (tx) => {
      const [last] = await tx.query<{ finished_at: string; his_today: string }>(
        `SELECT finished_at, his_today FROM sync_run
          WHERE ok AND job = 'opd' ORDER BY finished_at DESC LIMIT 1`,
      );
      if (!last) {
        throw new ApiError(503, "SYNC_NOT_READY", "ยังไม่มีข้อมูลการรอพบแพทย์จากการซิงก์ HOSxP");
      }
      const rows = await tx.query<StateRow>(
        `SELECT s.clinic_code, c.clinic_name, s.waiting_now, s.waiting_for_doctor, s.longest_wait_minutes,
                s.seen_today, s.visits_today, s.seen_last_hour, s.doctors_active, s.wait_minutes,
                s.screen_wait_minutes, s.screen_excluded, s.rx_wait_minutes, s.rx_excluded, s.seen_with_rx,
                s.longest_screen_wait_minutes, s.lab_waiting, s.longest_screen_wait_lab,
                s.lab_not_received, s.lab_in_lab, s.lab_since_sum, s.lab_since_n, s.lab_longest_minutes
           FROM opd_state s
           JOIN opd_clinic_catalog c ON c.clinic_code = s.clinic_code
          WHERE ${SHOWN_BY_CATALOG} AND (c.active OR s.visits_today > 0 OR s.waiting_now > 0)
          ORDER BY c.sort_order, s.visits_today DESC, s.clinic_code`,
      );
      const hours = await tx.query<HourRow>(
        `SELECT h.hour, sum(h.arrived)::int AS arrived, sum(h.seen)::int AS seen,
                sum(h.wait_sum)::int AS wait_sum, sum(h.wait_n)::int AS wait_n,
                sum(h.screen_wait_sum)::int AS screen_wait_sum, sum(h.screen_wait_n)::int AS screen_wait_n
           FROM opd_hourly h
           JOIN opd_clinic_catalog c ON c.clinic_code = h.clinic_code
          WHERE h.visit_date = $1::date AND ${SHOWN_BY_CATALOG}
          GROUP BY h.hour`,
        [last.his_today],
      );

      // Visit flow: hospital-wide, ALL visits (hidden clinics included — it is
      // the total of the day, not a clinic view). One sync writes all buckets
      // of a day together, so their sum is the day's ovst count.
      const flowRows = await tx.query<{ bucket: string; visits: number; finished_at: string }>(
        `SELECT f.bucket, f.visits, r.finished_at
           FROM opd_flow f JOIN sync_run r ON r.id = f.sync_run_id
          WHERE f.visit_date = $1::date`,
        [last.his_today],
      );
      let flow: OpdFlow | null = null;
      if (flowRows.length > 0) {
        const byKey = new Map(flowRows.map((f) => [f.bucket, f.visits]));
        const buckets = FLOW_DEFS.map((d) => ({ key: d.key, label: d.label, count: byKey.get(d.key) ?? 0 }));
        flow = {
          total: buckets.reduce((n, b) => n + b.count, 0),
          buckets,
          asOf: flowRows[0].finished_at,
        };
      }

      const clinics: ClinicWait[] = rows.map((r) => {
        const waits = r.wait_minutes ?? [];
        return {
          clinicCode: r.clinic_code,
          clinicName: r.clinic_name,
          waitingNow: r.waiting_now,
          waitingForDoctor: r.waiting_for_doctor,
          labWaiting: r.lab_waiting,
          labDetail: r.lab_waiting === null ? null : labDetailOf([r]),
          longestWaitMinutes: r.longest_wait_minutes,
          seenToday: r.seen_today,
          avgWaitMinutes: roundOrNull(mean(waits)),
          medianWaitMinutes: roundOrNull(median(waits)),
          p90WaitMinutes: roundOrNull(percentile(waits, 0.9)),
          doctorsActive: r.doctors_active,
          seenLastHour: r.seen_last_hour,
          estimatedWaitMinutes: estimateWait(r.waiting_now, r.seen_last_hour),
          screenToDoctor: segment(r.screen_wait_minutes ?? [], r.screen_excluded, r.seen_today),
          doctorToRx: segment(r.rx_wait_minutes ?? [], r.rx_excluded, r.seen_with_rx),
          longestScreenWaitMinutes: r.longest_screen_wait_minutes,
          longestScreenWaitLab: r.longest_screen_wait_minutes === null ? null : r.longest_screen_wait_lab,
          estimatedDoctorWaitMinutes: estimateWait(r.waiting_for_doctor, r.seen_last_hour),
        };
      });

      const byHour = new Map(hours.map((h) => [h.hour, h]));
      const hourly: OpdHourPoint[] = Array.from({ length: 24 }, (_, hour) => {
        const h = byHour.get(hour);
        return {
          hour,
          arrived: h?.arrived ?? 0,
          seen: h?.seen ?? 0,
          avgWaitMinutes: h && h.wait_n > 0 ? Math.round(h.wait_sum / h.wait_n) : null,
          avgScreenWaitMinutes: h && h.screen_wait_n > 0 ? Math.round(h.screen_wait_sum / h.screen_wait_n) : null,
        };
      });

      const all = mergeSorted(rows.map((r) => r.wait_minutes ?? []));
      type SumKey = "waiting_now" | "waiting_for_doctor" | "seen_today" | "screen_excluded" | "rx_excluded" | "seen_with_rx";
      const sum = (k: SumKey) => rows.reduce((n, r) => n + r[k], 0);
      const longestScreen = rows.reduce<number | null>(
        (m, r) => (r.longest_screen_wait_minutes === null ? m : Math.max(m ?? 0, r.longest_screen_wait_minutes)),
        null,
      );
      return {
        asOf: last.finished_at,
        stale: isOpdStale(last.finished_at),
        date: last.his_today,
        flow,
        clinics,
        hourly,
        totals: {
          waitingNow: sum("waiting_now"),
          waitingForDoctor: sum("waiting_for_doctor"),
          labWaiting: rows.some((r) => r.lab_waiting === null) ? null : rows.reduce((n, r) => n + (r.lab_waiting ?? 0), 0),
          labDetail: rows.some((r) => r.lab_waiting === null) ? null : labDetailOf(rows),
          seenToday: sum("seen_today"),
          avgWaitMinutes: roundOrNull(mean(all)),
          medianWaitMinutes: roundOrNull(median(all)),
          p90WaitMinutes: roundOrNull(percentile(all, 0.9)),
          longestWaitMinutes: rows.reduce((m, r) => Math.max(m, r.longest_wait_minutes), 0),
          screenToDoctor: segment(
            mergeSorted(rows.map((r) => r.screen_wait_minutes ?? [])),
            sum("screen_excluded"),
            sum("seen_today"),
          ),
          doctorToRx: segment(mergeSorted(rows.map((r) => r.rx_wait_minutes ?? [])), sum("rx_excluded"), sum("seen_with_rx")),
          longestScreenWaitMinutes: longestScreen,
          longestScreenWaitLab: longestLab(clinics, longestScreen),
        },
      };
    },
    { snapshot: true },
  );
}

/**
 * Whether the longest wait after screening of all clinics (`longest`) is
 * one waiting for a lab: true when a clinic with that wait says so, null
 * when none of them knows (or nobody screened is waiting), else false.
 */
export function longestLab(
  clinics: Pick<ClinicWait, "longestScreenWaitMinutes" | "longestScreenWaitLab">[],
  longest: number | null,
): boolean | null {
  if (longest === null) return null;
  const top = clinics.filter((c) => c.longestScreenWaitMinutes === longest);
  if (top.some((c) => c.longestScreenWaitLab === true)) return true;
  return top.some((c) => c.longestScreenWaitLab === false) ? false : null;
}

/**
 * Current OPD board. Memoised for 10 s per process so many browsers
 * polling the public board cost PostgreSQL one set of queries.
 */
export function getOpdBoard(): Promise<OpdBoard> {
  const now = Date.now();
  const cached = store.__waitOpdBoard;
  if (cached && now - cached.at < BOARD_TTL_MS) return cached.value;
  const value = buildBoard();
  store.__waitOpdBoard = { at: now, value };
  value.catch(() => {
    if (store.__waitOpdBoard?.value === value) store.__waitOpdBoard = undefined;
  });
  return value;
}
