import "server-only";

import type { Queryable } from "@/lib/db/pg";

import { HISTORY_MIN_DATE } from "./history-types";
import type { ProvinceGroupRow } from "./province-stats";

/**
 * The ONE read path of the province's standard query figures (db/022
 * wait.opd_std_day / opd_std_group / opd_std_department) for the web app:
 * the แบบจังหวัด tab (province.ts) and /opd/history (history-std.ts) use these
 * same SQL statements, so a department and range give the same numbers on
 * both pages. Read-only, constants only (no input in the SQL text).
 */

export interface StdMeta {
  /** null = no computed day (or db/022 not applied). */
  firstDay: string | null;
  lastDay: string | null;
  /** Changes whenever computed days or department names change. */
  version: string;
}

/** Meta of the computed days; db/022 not applied = no day. */
export async function readStdMeta(db: Queryable): Promise<StdMeta> {
  const [ok] = await db.query<{ ok: boolean }>("SELECT to_regclass('wait.opd_std_day') IS NOT NULL AS ok");
  if (!ok?.ok) return { firstDay: null, lastDay: null, version: "none" };
  const [row] = await db.query<{ first_day: string | null; last_day: string | null; version: string }>(
    `SELECT min(visit_date) AS first_day, max(visit_date) AS last_day,
            concat_ws('|', count(*), max(computed_at),
                      (SELECT md5(coalesce(string_agg(dep_code || '=' || dep_name, ',' ORDER BY dep_code), ''))
                         FROM opd_std_department)) AS version
       FROM opd_std_day
      WHERE visit_date >= $1::date`,
    [HISTORY_MIN_DATE],
  );
  return { firstDay: row.first_day, lastDay: row.last_day, version: row.version };
}

/** Sums of the four measures (offsite added up), as ProvinceGroupRow. */
const SUMS = `sum(g.visits)::int AS visits,
              sum(g.screen_n)::int AS screen_n, sum(g.screen_sec)::float8 AS screen_sec,
              sum(g.doctor_n)::int AS doctor_n, sum(g.doctor_sec)::float8 AS doctor_sec,
              sum(g.drug_n)::int AS drug_n, sum(g.drug_sec)::float8 AS drug_sec,
              sum(g.total_n)::int AS total_n, sum(g.total_sec)::float8 AS total_sec,
              sum(g.screen_neg + g.doctor_neg + g.drug_neg + g.total_neg)::int AS neg`;

/** from..to summed per department, period, appointment and lab / X-ray. */
export function loadStdRows(tx: Queryable, from: string, to: string): Promise<ProvinceGroupRow[]> {
  return tx.query<ProvinceGroupRow>(
    `SELECT g.dep_code, g.period, g.appt, g.lab_xray, ${SUMS}
       FROM opd_std_group g
       JOIN opd_std_day d ON d.visit_date = g.visit_date
      WHERE g.visit_date BETWEEN $1::date AND $2::date
      GROUP BY 1, 2, 3, 4`,
    [from, to],
  );
}

/**
 * from..to summed per day or month (all departments together), period,
 * appointment and lab / X-ray; dep_code holds the day "YYYY-MM-DD" or the
 * month "YYYY-MM", so buildProvinceRows() makes one row per point.
 */
export function loadStdTrendRows(tx: Queryable, from: string, to: string, granularity: "day" | "month"): Promise<ProvinceGroupRow[]> {
  const bucket = granularity === "day" ? "to_char(g.visit_date, 'YYYY-MM-DD')" : "to_char(g.visit_date, 'YYYY-MM')";
  return tx.query<ProvinceGroupRow>(
    `SELECT ${bucket} AS dep_code, g.period, g.appt, g.lab_xray, ${SUMS}
       FROM opd_std_group g
       JOIN opd_std_day d ON d.visit_date = g.visit_date
      WHERE g.visit_date BETWEEN $1::date AND $2::date
      GROUP BY 1, 2, 3, 4`,
    [from, to],
  );
}

/** Computed days of from..to, in all and per day / month ("YYYY-MM-DD" or "YYYY-MM" -> days). */
export async function loadStdDays(
  tx: Queryable,
  from: string,
  to: string,
  granularity: "day" | "month" = "month",
): Promise<{ days: number; byBucket: Map<string, number> }> {
  const bucket = granularity === "day" ? "to_char(visit_date, 'YYYY-MM-DD')" : "to_char(visit_date, 'YYYY-MM')";
  const rows = await tx.query<{ b: string; days: number }>(
    `SELECT ${bucket} AS b, count(*)::int AS days FROM opd_std_day
      WHERE visit_date BETWEEN $1::date AND $2::date GROUP BY 1`,
    [from, to],
  );
  return { days: rows.reduce((n, r) => n + r.days, 0), byBucket: new Map(rows.map((r) => [r.b, r.days])) };
}

/** kskdepartment names (the province's opd_name) by code. */
export async function loadStdNames(tx: Queryable): Promise<Map<string, string>> {
  const rows = await tx.query<{ dep_code: string; dep_name: string }>("SELECT dep_code, dep_name FROM opd_std_department");
  return new Map(rows.map((n) => [n.dep_code, n.dep_name]));
}

// ---------------------------------------------------------------------------
// db/025: the same visits by spclty (wait.opd_std_spclty_day / _group /
// opd_std_spclty), the แบบจังหวัด tab "แบ่งตาม สาขา". Two definitions of
// the same rows (scripts/lib/hosxp-opd-std.mjs header "Manual"):
//   manual  the province's manual: admitted visits left out, drug / total
//           with the drug sent by post / rider = 0 (drug_m / total_m), extra
//           test = LAB / X-RAY or a special investigation
//   txt     the province's txt query: every visit, drug / total, extra
//           test = LAB / X-RAY
// lab_xray of the ProvinceGroupRow = the definition's extra test.
// ---------------------------------------------------------------------------

export type SpcltyDefinition = "manual" | "txt";

/** Meta of the days with spclty figures (db/025); not applied = no day. */
export async function readSpcltyMeta(db: Queryable): Promise<StdMeta> {
  const [ok] = await db.query<{ ok: boolean }>("SELECT to_regclass('wait.opd_std_spclty_day') IS NOT NULL AS ok");
  if (!ok?.ok) return { firstDay: null, lastDay: null, version: "none" };
  const [row] = await db.query<{ first_day: string | null; last_day: string | null; version: string }>(
    `SELECT min(visit_date) AS first_day, max(visit_date) AS last_day,
            concat_ws('|', 'spclty', count(*), max(computed_at),
                      (SELECT md5(coalesce(string_agg(spclty || '=' || name, ',' ORDER BY spclty), ''))
                         FROM opd_std_spclty)) AS version
       FROM opd_std_spclty_day
      WHERE visit_date >= $1::date`,
    [HISTORY_MIN_DATE],
  );
  return { firstDay: row.first_day, lastDay: row.last_day, version: row.version };
}

const SPCLTY_SQL: Record<SpcltyDefinition, string> = {
  manual: `SELECT g.spclty AS dep_code, g.period, g.appt, (g.lab_xray OR g.special) AS lab_xray,
                  sum(g.visits)::int AS visits,
                  sum(g.screen_n)::int AS screen_n, sum(g.screen_sec)::float8 AS screen_sec,
                  sum(g.doctor_n)::int AS doctor_n, sum(g.doctor_sec)::float8 AS doctor_sec,
                  sum(g.drug_m_n)::int AS drug_n, sum(g.drug_m_sec)::float8 AS drug_sec,
                  sum(g.total_m_n)::int AS total_n, sum(g.total_m_sec)::float8 AS total_sec,
                  sum(g.screen_neg + g.doctor_neg + g.drug_m_neg + g.total_m_neg)::int AS neg
             FROM opd_std_spclty_group g
             JOIN opd_std_spclty_day d ON d.visit_date = g.visit_date
            WHERE g.visit_date BETWEEN $1::date AND $2::date
              AND NOT g.admitted
            GROUP BY 1, 2, 3, 4`,
  txt: `SELECT g.spclty AS dep_code, g.period, g.appt, g.lab_xray, ${SUMS}
          FROM opd_std_spclty_group g
          JOIN opd_std_spclty_day d ON d.visit_date = g.visit_date
         WHERE g.visit_date BETWEEN $1::date AND $2::date
         GROUP BY 1, 2, 3, 4`,
};

/** from..to summed per spclty, period, appointment and the definition's extra test. */
export function loadSpcltyRows(tx: Queryable, from: string, to: string, definition: SpcltyDefinition): Promise<ProvinceGroupRow[]> {
  return tx.query<ProvinceGroupRow>(SPCLTY_SQL[definition === "txt" ? "txt" : "manual"], [from, to]);
}

/** Days with spclty figures in from..to. */
export async function loadSpcltyDays(tx: Queryable, from: string, to: string): Promise<number> {
  const [row] = await tx.query<{ days: number }>(
    "SELECT count(*)::int AS days FROM opd_std_spclty_day WHERE visit_date BETWEEN $1::date AND $2::date",
    [from, to],
  );
  return row?.days ?? 0;
}

/** spclty names (the province's opd_name) by code. */
export async function loadSpcltyNames(tx: Queryable): Promise<Map<string, string>> {
  const rows = await tx.query<{ spclty: string; name: string }>("SELECT spclty, name FROM opd_std_spclty");
  return new Map(rows.map((n) => [n.spclty, n.name]));
}

/** Today's provisional figures (db/023 wait.opd_std_today_*): the day row, null without db/023 or without a row. */
export interface StdTodayDay {
  visit_date: string;
  ovst_visits: number;
  included: number;
  closed: number;
  computed_at: string;
}

/**
 * The day of opd_std_today_day (it holds at most one) when it is today in
 * Asia/Bangkok; null when db/023 is not applied or the worker has not
 * written today yet.
 */
export async function loadStdTodayDay(tx: Queryable): Promise<StdTodayDay | null> {
  const [ok] = await tx.query<{ ok: boolean }>("SELECT to_regclass('wait.opd_std_today_day') IS NOT NULL AS ok");
  if (!ok?.ok) return null;
  const [row] = await tx.query<StdTodayDay>(
    `SELECT to_char(visit_date, 'YYYY-MM-DD') AS visit_date, ovst_visits, included, closed, computed_at
       FROM opd_std_today_day
      WHERE visit_date = (now() AT TIME ZONE 'Asia/Bangkok')::date`,
  );
  return row ?? null;
}

/** Today's group sums (same SUMS as the closed days), per department, period, appointment and lab / X-ray. */
export function loadStdTodayRows(tx: Queryable, day: string): Promise<ProvinceGroupRow[]> {
  return tx.query<ProvinceGroupRow>(
    `SELECT g.dep_code, g.period, g.appt, g.lab_xray, ${SUMS}
       FROM opd_std_today_group g
      WHERE g.visit_date = $1::date
      GROUP BY 1, 2, 3, 4`,
    [day],
  );
}
