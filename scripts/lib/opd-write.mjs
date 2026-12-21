// Per-day OPD aggregation rows and their PostgreSQL write, shared by
// scripts/sync-opd.mjs (live, every 5 min) and scripts/backfill-opd.mjs
// (one-time history). writeDay touches ONLY opd_hourly, opd_daily,
// opd_daily_origin and (when it finalizes) opd_daily_clinic_group,
// opd_daily_group and opd_daily_lab, writeSteps ONLY the step columns of
// opd_daily, opd_daily_origin, opd_daily_clinic_group, opd_daily_group and
// opd_daily_lab; both must run inside a transaction that holds the advisory
// lock LOCK_KEY. writeStdDay (db/022, the province's standard query) touches
// ONLY opd_std_day, opd_std_group and opd_std_department, under the same lock;
// writeStdToday (db/023, today's provisional figures) ONLY opd_std_today_day,
// opd_std_today_group and opd_std_department; writeBottleneck (db/024, the
// bottleneck of today) ONLY opd_bottleneck_day / _stage / _hourly. With
// `spclty` (db/025) writeStdDay also writes opd_std_spclty_day / _group and
// opd_std_spclty, writeStdToday opd_std_today_spclty_day / _group and
// opd_std_spclty, in the same transaction.

import { clinicGroupsOf, emptySteps, isCounted, LAB_SEGMENTS, waitStats } from "./hosxp-opd.mjs";
import { SPCLTY_MEASURES, STD_MEASURES } from "./hosxp-opd-std.mjs";

/** Segments of opd_daily_lab (db/020) in column order: the lab ones, then xray. */
const TAT_KEYS = [...LAB_SEGMENTS, "xray"];
const TAT_FIELDS = ["n", "sec", "over60", "over120", "dropped"];

/**
 * Replaces the lab and X-ray turnaround (db/020) of a finalized day. Must run
 * in the transaction that sets steps_at = lab_tat_at = now() in the day's
 * opd_daily rows, with `lab` = aggregateLab() of the same visits.
 */
export async function writeLab(client, day, lab) {
  if (!Array.isArray(lab)) throw new Error("writeLab needs the lab turnaround of the day (aggregateLab)");
  await client.query("DELETE FROM opd_daily_lab WHERE visit_date = $1::date", [day]);
  if (lab.length === 0) return;
  const cols = TAT_KEYS.flatMap((k) => TAT_FIELDS.map((f) => `${k}_${f}`));
  // $1 day, $2 period, $3 appt, $4 lab_visits, $5 xray_visits, then one array per column
  const arrays = TAT_KEYS.flatMap((k) => TAT_FIELDS.map((f) => lab.map((r) => r[k][f])));
  const types = TAT_FIELDS.map((f) => (f === "sec" ? "bigint[]" : "int[]"));
  const unnest = cols.map((_, i) => `$${i + 6}::${types[i % TAT_FIELDS.length]}`).join(", ");
  await client.query(
    `INSERT INTO opd_daily_lab (visit_date, period, appt, lab_visits, xray_visits, ${cols.join(", ")}, computed_at)
     SELECT $1::date, x.p, x.a, x.lv, x.xv, ${cols.map((c) => `x.${c}`).join(", ")}, now()
       FROM unnest($2::text[], $3::boolean[], $4::int[], $5::int[], ${unnest})
            AS x(p, a, lv, xv, ${cols.join(", ")})`,
    [day, lab.map((r) => r.period), lab.map((r) => r.appt), lab.map((r) => r.labVisits), lab.map((r) => r.xrayVisits), ...arrays],
  );
}

/**
 * Replaces the provincial groups (db/019) of a finalized day. Must run in the
 * transaction that sets steps_at = groups_at = now() in the day's opd_daily
 * rows, with `groups` = aggregateGroups() of the same visits.
 */
export async function writeGroups(client, day, groups) {
  if (!Array.isArray(groups)) throw new Error("writeGroups needs the groups of the day (aggregateGroups)");
  await client.query("DELETE FROM opd_daily_group WHERE visit_date = $1::date", [day]);
  if (groups.length === 0) return;
  await client.query(
    `INSERT INTO opd_daily_group (visit_date, period, appt, lab, xray, special, seen, steps_n,
                                  step_wait_screen_sec, step_screen_sec, step_wait_doctor_sec, step_doctor_sec,
                                  step_wait_rx_sec, computed_at)
     SELECT $1::date, x.p, x.a, x.l, x.xr, x.s, x.seen, x.n, x.s1, x.s2, x.s3, x.s4, x.s5, now()
       FROM unnest($2::text[], $3::boolean[], $4::boolean[], $5::boolean[], $6::boolean[], $7::int[], $8::int[],
                   $9::bigint[], $10::bigint[], $11::bigint[], $12::bigint[], $13::bigint[])
            AS x(p, a, l, xr, s, seen, n, s1, s2, s3, s4, s5)`,
    [
      day,
      groups.map((g) => g.period),
      groups.map((g) => g.appt),
      groups.map((g) => g.lab),
      groups.map((g) => g.xray),
      groups.map((g) => g.special),
      groups.map((g) => g.seen),
      groups.map((g) => g.steps.n),
      groups.map((g) => g.steps.waitScreen),
      groups.map((g) => g.steps.screen),
      groups.map((g) => g.steps.waitDoctor),
      groups.map((g) => g.steps.doctor),
      groups.map((g) => g.steps.waitRx),
    ],
  );
}

/**
 * Replaces the per-clinic groups (db/021) of some clinics of a finalized day.
 * `clinics` must be exactly those whose opd_daily row this transaction set
 * steps_at and clinic_groups_at = now() in, with the steps of the same
 * `rows` (dayRows: the groups are r.e.groups of aggregateDay, header
 * "Service steps"). Like writeOrigins.
 */
export async function writeClinicGroups(client, day, rows, clinics) {
  await client.query("DELETE FROM opd_daily_clinic_group WHERE visit_date = $1::date AND clinic_code = ANY($2::text[])", [
    day,
    clinics,
  ]);
  const g = rows
    .filter((r) => clinics.includes(r.clinic))
    .flatMap((r) => clinicGroupsOf(r.e).map((x) => ({ clinic: r.clinic, ...x })));
  if (g.length === 0) return;
  await client.query(
    `INSERT INTO opd_daily_clinic_group (visit_date, clinic_code, period, appt, lab, xray, special, seen, steps_n,
                                         step_wait_screen_sec, step_screen_sec, step_wait_doctor_sec, step_doctor_sec,
                                         step_wait_rx_sec, computed_at)
     SELECT $1::date, x.c, x.p, x.a, x.l, x.xr, x.s, x.seen, x.n, x.s1, x.s2, x.s3, x.s4, x.s5, now()
       FROM unnest($2::text[], $3::text[], $4::boolean[], $5::boolean[], $6::boolean[], $7::boolean[], $8::int[],
                   $9::int[], $10::bigint[], $11::bigint[], $12::bigint[], $13::bigint[], $14::bigint[])
            AS x(c, p, a, l, xr, s, seen, n, s1, s2, s3, s4, s5)`,
    [
      day,
      g.map((x) => x.clinic),
      g.map((x) => x.period),
      g.map((x) => x.appt),
      g.map((x) => x.lab),
      g.map((x) => x.xray),
      g.map((x) => x.special),
      g.map((x) => x.seen),
      g.map((x) => x.steps.n),
      g.map((x) => x.steps.waitScreen),
      g.map((x) => x.steps.screen),
      g.map((x) => x.steps.waitDoctor),
      g.map((x) => x.steps.doctor),
      g.map((x) => x.steps.waitRx),
    ],
  );
}

export const LOCK_KEY = 72_517_086; // beds sync uses ...085, migrate ...084

/** Clinic set = clinics of the last 28 days + any clinic with a doctor exam (of a counted visit) in `visits`. */
export function clinicSetOf(clinics28, ...visitLists) {
  const set = new Set(clinics28.keys());
  for (const list of visitLists) for (const v of list) if (v.docDep && isCounted(v)) set.add(v.docDep);
  return set;
}

/** Per-clinic rows of one day, ready to write. */
export function dayRows(agg, names) {
  return [...agg].map(([clinic, e]) => {
    const s = waitStats(e.waits);
    return {
      clinic,
      name: names.get(clinic) ?? `แผนก ${clinic}`,
      visits: e.visits,
      seen: e.seen,
      waits: e.waits,
      ...s,
      hourly: e.hourly,
      e,
      // RESTRICTED (db/012): never log or print them
      origins: [...e.origins].map(([code, o]) => ({ code, name: originName(code, names), ...o })),
    };
  });
}

const originName = (code, names) => (code === "" ? "" : (names.get(code) ?? `แผนก ${code}`).slice(0, 120));

/**
 * Replaces the origins (db/012) of some clinics of a finalized day.
 * `clinics` must be exactly those whose opd_daily row this transaction set
 * steps_at and origins_at = now() in, with the steps of the same `rows`.
 */
export async function writeOrigins(client, day, rows, clinics) {
  await client.query("DELETE FROM opd_daily_origin WHERE visit_date = $1::date AND clinic_code = ANY($2::text[])", [
    day,
    clinics,
  ]);
  const o = rows
    .filter((r) => clinics.includes(r.clinic))
    .flatMap((r) => r.origins.filter((x) => x.seen > 0).map((x) => ({ clinic: r.clinic, ...x })));
  await client.query(
    `INSERT INTO opd_daily_origin (visit_date, clinic_code, origin_code, origin_name, seen, steps_n,
                                   step_wait_screen_sec, step_screen_sec, step_wait_doctor_sec, step_doctor_sec,
                                   step_wait_rx_sec)
     SELECT $1::date, x.c, x.o, x.name, x.s, x.sn, x.s1, x.s2, x.s3, x.s4, x.s5
       FROM unnest($2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::bigint[], $8::bigint[],
                   $9::bigint[], $10::bigint[], $11::bigint[])
            AS x(c, o, name, s, sn, s1, s2, s3, s4, s5)`,
    [
      day,
      o.map((x) => x.clinic),
      o.map((x) => x.code),
      o.map((x) => x.name),
      o.map((x) => x.seen),
      o.map((x) => x.steps.n),
      o.map((x) => x.steps.waitScreen),
      o.map((x) => x.steps.screen),
      o.map((x) => x.steps.waitDoctor),
      o.map((x) => x.steps.doctor),
      o.map((x) => x.steps.waitRx),
    ],
  );
}

/**
 * Why a recount of a finalized day (sync-opd --resteps, backfill-opd
 * --steps-only) may be a bad HOSxP read and must not be stored, or null.
 * visits: all visits read; storedSeen: sum(seen) of the stored day.
 */
export function restepsProblem(visits, ovstCount, storedSeen) {
  if (visits.length !== ovstCount) return "COUNT_MISMATCH";
  if (visits.length === 0) return "NO_VISITS";
  const exams = visits.filter((v) => v.docDep && !v.er); // off-site too
  if (!exams.some(isCounted) && exams.length < storedSeen) return "NONE_SEEN";
  return null;
}

/**
 * Recount of a finalized day: writes ONLY the service-step columns
 * (db/011) and their no-lab total (db/017) in EVERY finalized row of the
 * day, the origins (db/012) and the per-clinic groups (db/021) of those
 * rows, the provincial groups (db/019) and the lab turnaround (db/020) of
 * the day, all from the same visits: `rows`, `groups` (aggregateGroups)
 * and `lab` (aggregateLab) of one read (one transaction: steps_at =
 * steps_nolab_at = origins_at = groups_at = lab_tat_at = clinic_groups_at =
 * computed_at of the groups, the per-clinic groups and the lab rows). visits, seen,
 * segments, opd_hourly, finalized_at and updated_at do not change. A clinic
 * without qualifying visits in the recount gets 0; no row is added. The
 * groups cover the whole hospital, so they also hold the visits left out.
 * -> number of qualifying visits left out (their clinic has no row)
 */
export async function writeSteps(client, day, rows, groups, lab) {
  if (!Array.isArray(groups)) throw new Error("writeSteps needs the groups of the day (aggregateGroups)");
  if (!Array.isArray(lab)) throw new Error("writeSteps needs the lab turnaround of the day (aggregateLab)");
  const d = rows.filter((r) => r.e.steps.n > 0);
  const res = await client.query(
    `UPDATE opd_daily o
        SET steps_n = coalesce(x.n, 0), step_wait_screen_sec = coalesce(x.s1, 0), step_screen_sec = coalesce(x.s2, 0),
            step_wait_doctor_sec = coalesce(x.s3, 0), step_doctor_sec = coalesce(x.s4, 0),
            step_wait_rx_sec = coalesce(x.s5, 0), steps_at = now(), origins_at = now(),
            steps_nolab_n = coalesce(x.nn, 0), steps_nolab_total_sec = coalesce(x.ns, 0), steps_nolab_at = now(),
            groups_at = now(), lab_tat_at = now(), clinic_groups_at = now()
       FROM opd_daily k
       LEFT JOIN unnest($2::text[], $3::int[], $4::bigint[], $5::bigint[], $6::bigint[], $7::bigint[], $8::bigint[],
                        $9::int[], $10::bigint[])
              AS x(c, n, s1, s2, s3, s4, s5, nn, ns) ON x.c = k.clinic_code
      WHERE k.visit_date = $1::date AND k.finalized_at IS NOT NULL
        AND o.visit_date = k.visit_date AND o.clinic_code = k.clinic_code
      RETURNING o.clinic_code, o.steps_n`,
    [
      day,
      d.map((r) => r.clinic),
      d.map((r) => r.e.steps.n),
      d.map((r) => r.e.steps.waitScreen),
      d.map((r) => r.e.steps.screen),
      d.map((r) => r.e.steps.waitDoctor),
      d.map((r) => r.e.steps.doctor),
      d.map((r) => r.e.steps.waitRx),
      d.map((r) => r.e.steps.nolabN),
      d.map((r) => r.e.steps.nolabSec),
    ],
  );
  await writeOrigins(client, day, rows, res.rows.map((r) => r.clinic_code));
  await writeClinicGroups(client, day, rows, res.rows.map((r) => r.clinic_code));
  await writeGroups(client, day, groups);
  await writeLab(client, day, lab);
  return d.reduce((n, r) => n + r.e.steps.n, 0) - res.rows.reduce((n, r) => n + r.steps_n, 0);
}

/**
 * Replaces the rows of an open day; `finalize` closes it. The service
 * steps (db/011), their no-lab total (db/017), the origins (db/012), the
 * per-clinic groups (db/021, from `rows`), the provincial groups (db/019,
 * `groups` = aggregateGroups of the same visits)
 * and the lab turnaround (db/020, `lab` = aggregateLab of them; both
 * required to finalize) are written only then (before: steps 0, no-lab NULL,
 * no origin rows, steps_at, steps_nolab_at, origins_at, groups_at,
 * lab_tat_at and clinic_groups_at NULL).
 * Otherwise older code (a rollback) could finalize the day with steps_at or
 * origins_at set and the figures of only a part of the day. A row that is
 * already finalized keeps its steps, its origins and its per-clinic groups
 * (its groups_at, lab_tat_at and clinic_groups_at then differ, so the
 * groups, the lab turnaround and the per-clinic groups of that day are not
 * valid until a recount).
 */
export async function writeDay(client, day, rows, finalize, groups, lab) {
  if (finalize && !Array.isArray(groups)) throw new Error("writeDay needs the groups of the day to finalize it (aggregateGroups)");
  if (finalize && !Array.isArray(lab)) throw new Error("writeDay needs the lab turnaround of the day to finalize it (aggregateLab)");
  await client.query("DELETE FROM opd_hourly WHERE visit_date = $1", [day]);
  const hc = [], hh = [], ha = [], hs = [], hws = [], hwn = [], hss = [], hsn = [];
  for (const r of rows) {
    r.hourly.forEach((x, hour) => {
      if (!x.arrived && !x.seen) return;
      hc.push(r.clinic); hh.push(hour); ha.push(x.arrived); hs.push(x.seen); hws.push(x.waitSum); hwn.push(x.waitN);
      hss.push(x.screenSum); hsn.push(x.screenN);
    });
  }
  await client.query(
    `INSERT INTO opd_hourly (visit_date, clinic_code, hour, arrived, seen, wait_sum, wait_n, screen_wait_sum, screen_wait_n)
     SELECT $1::date, x.c, x.h, x.a, x.s, x.ws, x.wn, x.ss, x.sn
       FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::int[], $7::int[], $8::int[], $9::int[])
            AS x(c, h, a, s, ws, wn, ss, sn)`,
    [day, hc, hh, ha, hs, hws, hwn, hss, hsn],
  );
  const d = rows.filter((r) => r.visits > 0);
  const steps = d.map((r) => (finalize ? r.e.steps : emptySteps()));
  const written = await client.query(
    `INSERT INTO opd_daily (visit_date, clinic_code, clinic_name, visits, seen, avg_wait, median_wait, p90_wait,
                            within60_pct, wait_minutes, finalized_at, updated_at,
                            screen_wait_minutes, screen_excluded, rx_wait_minutes, rx_excluded, seen_with_rx, segments_at,
                            steps_n, step_wait_screen_sec, step_screen_sec, step_wait_doctor_sec, step_doctor_sec,
                            step_wait_rx_sec, steps_at, origins_at,
                            steps_nolab_n, steps_nolab_total_sec, steps_nolab_at, groups_at, lab_tat_at,
                            clinic_groups_at)
     SELECT $1::date, x.c, x.name, x.v, x.s, x.avg, x.med, x.p90, x.w60,
            CASE WHEN x.waits = '' THEN '{}'::int[] ELSE string_to_array(x.waits, ',')::int[] END,
            CASE WHEN $2::boolean THEN now() END, now(),
            CASE WHEN x.sw = '' THEN '{}'::int[] ELSE string_to_array(x.sw, ',')::int[] END, x.sx,
            CASE WHEN x.rw = '' THEN '{}'::int[] ELSE string_to_array(x.rw, ',')::int[] END, x.rx, x.swr, now(),
            x.sn, x.s1, x.s2, x.s3, x.s4, x.s5, CASE WHEN $2::boolean THEN now() END,
            CASE WHEN $2::boolean THEN now() END,
            CASE WHEN $2::boolean THEN x.nn END, CASE WHEN $2::boolean THEN x.ns END,
            CASE WHEN $2::boolean THEN now() END, CASE WHEN $2::boolean THEN now() END,
            CASE WHEN $2::boolean THEN now() END, CASE WHEN $2::boolean THEN now() END
       FROM unnest($3::text[], $4::text[], $5::int[], $6::int[], $7::numeric[], $8::numeric[], $9::numeric[],
                   $10::numeric[], $11::text[], $12::text[], $13::int[], $14::text[], $15::int[], $16::int[],
                   $17::int[], $18::bigint[], $19::bigint[], $20::bigint[], $21::bigint[], $22::bigint[],
                   $23::int[], $24::bigint[])
            AS x(c, name, v, s, avg, med, p90, w60, waits, sw, sx, rw, rx, swr, sn, s1, s2, s3, s4, s5, nn, ns)
     ON CONFLICT (visit_date, clinic_code) DO UPDATE
       SET clinic_name = EXCLUDED.clinic_name, visits = EXCLUDED.visits, seen = EXCLUDED.seen,
           avg_wait = EXCLUDED.avg_wait, median_wait = EXCLUDED.median_wait, p90_wait = EXCLUDED.p90_wait,
           within60_pct = EXCLUDED.within60_pct, wait_minutes = EXCLUDED.wait_minutes,
           screen_wait_minutes = EXCLUDED.screen_wait_minutes, screen_excluded = EXCLUDED.screen_excluded,
           rx_wait_minutes = EXCLUDED.rx_wait_minutes, rx_excluded = EXCLUDED.rx_excluded,
           seen_with_rx = EXCLUDED.seen_with_rx, segments_at = EXCLUDED.segments_at,
           steps_n = EXCLUDED.steps_n, step_wait_screen_sec = EXCLUDED.step_wait_screen_sec,
           step_screen_sec = EXCLUDED.step_screen_sec, step_wait_doctor_sec = EXCLUDED.step_wait_doctor_sec,
           step_doctor_sec = EXCLUDED.step_doctor_sec, step_wait_rx_sec = EXCLUDED.step_wait_rx_sec,
           steps_at = EXCLUDED.steps_at, origins_at = EXCLUDED.origins_at,
           steps_nolab_n = EXCLUDED.steps_nolab_n, steps_nolab_total_sec = EXCLUDED.steps_nolab_total_sec,
           steps_nolab_at = EXCLUDED.steps_nolab_at, groups_at = EXCLUDED.groups_at, lab_tat_at = EXCLUDED.lab_tat_at,
           clinic_groups_at = EXCLUDED.clinic_groups_at, finalized_at = EXCLUDED.finalized_at, updated_at = now()
       WHERE opd_daily.finalized_at IS NULL
     RETURNING clinic_code`,
    [
      day,
      finalize,
      d.map((r) => r.clinic),
      d.map((r) => r.name),
      d.map((r) => r.visits),
      d.map((r) => r.seen),
      d.map((r) => r.avg),
      d.map((r) => r.median),
      d.map((r) => r.p90),
      d.map((r) => r.within60),
      d.map((r) => r.waits.join(",")),
      d.map((r) => r.e.screenWaits.join(",")),
      d.map((r) => r.e.screenExcluded),
      d.map((r) => r.e.rxWaits.join(",")),
      d.map((r) => r.e.rxExcluded),
      d.map((r) => r.e.seenWithRx),
      steps.map((s) => s.n),
      steps.map((s) => s.waitScreen),
      steps.map((s) => s.screen),
      steps.map((s) => s.waitDoctor),
      steps.map((s) => s.doctor),
      steps.map((s) => s.waitRx),
      steps.map((s) => s.nolabN),
      steps.map((s) => s.nolabSec),
    ],
  );
  if (finalize) {
    // clinics with a row from an earlier run but no visit in the recount
    const emptied = await client.query(
      `UPDATE opd_daily SET visits = 0, seen = 0, avg_wait = NULL, median_wait = NULL, p90_wait = NULL,
              within60_pct = NULL, wait_minutes = '{}', screen_wait_minutes = '{}', screen_excluded = 0,
              rx_wait_minutes = '{}', rx_excluded = 0, seen_with_rx = 0, segments_at = now(),
              steps_n = 0, step_wait_screen_sec = 0, step_screen_sec = 0, step_wait_doctor_sec = 0,
              step_doctor_sec = 0, step_wait_rx_sec = 0, steps_at = now(),
              steps_nolab_n = 0, steps_nolab_total_sec = 0, steps_nolab_at = now(), groups_at = now(),
              lab_tat_at = now(), clinic_groups_at = now(), origins_at = now(), finalized_at = now(), updated_at = now()
        WHERE visit_date = $1 AND finalized_at IS NULL
        RETURNING clinic_code`,
      [day],
    );
    const closed = [...written.rows, ...emptied.rows].map((r) => r.clinic_code);
    await writeOrigins(client, day, rows, closed);
    await writeClinicGroups(client, day, rows, closed);
    // only when this transaction finalized rows: never replace the groups of a day closed before
    if (closed.length > 0) {
      await writeGroups(client, day, groups);
      await writeLab(client, day, lab);
    }
  } else {
    await client.query(
      "DELETE FROM opd_daily WHERE visit_date = $1 AND finalized_at IS NULL AND NOT (clinic_code = ANY($2::text[]))",
      [day, d.map((r) => r.clinic)],
    );
  }
}

// ---------------------------------------------------------------------------
// The province's standard query (db/022, scripts/lib/hosxp-opd-std.mjs).
// ---------------------------------------------------------------------------

/** Whether db/022 is applied (the worker and the backfill do nothing for it before). */
export async function hasStdTables(client) {
  const res = await client.query("SELECT to_regclass('wait.opd_std_day') IS NOT NULL AS ok");
  return res.rows[0]?.ok === true;
}

/** Whether db/025 is applied (the spclty figures of the แบบจังหวัด tab; nothing is written for them before). */
export async function hasSpcltyTables(client) {
  const res = await client.query("SELECT to_regclass('wait.opd_std_spclty_day') IS NOT NULL AS ok");
  return res.rows[0]?.ok === true;
}

/**
 * Days of from..to (inclusive) that have no opd_std_day row, oldest first;
 * withSpclty (db/025 applied): also the days computed before db/025 (no
 * opd_std_spclty_day row), so the worker and the backfill fill them. Read-only.
 */
export async function missingStdDays(client, from, to, withSpclty = false) {
  const res = await client.query(
    withSpclty
      ? `SELECT d::date::text AS d
           FROM generate_series($1::date, $2::date, interval '1 day') AS d
          WHERE NOT EXISTS (SELECT 1 FROM opd_std_day s WHERE s.visit_date = d::date)
             OR NOT EXISTS (SELECT 1 FROM opd_std_spclty_day s WHERE s.visit_date = d::date)
          ORDER BY 1`
      : `SELECT d::date::text AS d
           FROM generate_series($1::date, $2::date, interval '1 day') AS d
          WHERE NOT EXISTS (SELECT 1 FROM opd_std_day s WHERE s.visit_date = d::date)
          ORDER BY 1`,
    [from, to],
  );
  return res.rows.map((r) => r.d);
}

/**
 * Replaces the standard-query figures of one day (db/022): its opd_std_day row,
 * its opd_std_group rows (aggregateStd of the day's visits) and the names of the
 * departments (fetchStdDepartments). ovstVisits = COUNT(*) FROM ovst of the
 * day, which must equal agg.read (the caller checks: a bad read is never
 * written). spclty (db/025, only when hasSpcltyTables): { agg:
 * aggregateStdSpclty() of the same visits, names: fetchStdLookups().spclties }
 * -> also opd_std_spclty_day / _group and the names; null = not written (the
 * day then stays "missing" for missingStdDays(..., true)). Must run inside a
 * transaction that holds LOCK_KEY.
 */
export async function writeStdDay(client, day, agg, departments, ovstVisits, source, spclty = null) {
  if (agg.read !== ovstVisits) throw new Error("writeStdDay: the visits read differ from COUNT(*) of ovst");
  if (spclty && spclty.agg.read !== agg.read) throw new Error("writeStdDay: the spclty figures are not of the same visits");
  await writeStdNames(client, departments);
  // cascades to opd_std_group and (db/025) opd_std_spclty_day / _group
  await client.query("DELETE FROM opd_std_day WHERE visit_date = $1::date", [day]);
  await client.query(
    "INSERT INTO opd_std_day (visit_date, ovst_visits, included, computed_at, source) VALUES ($1::date, $2, $3, now(), $4)",
    [day, ovstVisits, agg.included, source],
  );
  const n = await insertStdGroups(client, "opd_std_group", day, agg.groups);
  if (spclty) {
    await writeSpcltyNames(client, spclty.names);
    await client.query("INSERT INTO opd_std_spclty_day (visit_date, included, admitted, computed_at) VALUES ($1::date, $2, $3, now())", [
      day,
      spclty.agg.included,
      admittedOf(spclty.agg),
    ]);
    await insertSpcltyGroups(client, "opd_std_spclty_group", day, spclty.agg.groups);
  }
  return n;
}

/** Included visits admitted from the visit (the sum over the groups). */
const admittedOf = (agg) => agg.groups.reduce((n, g) => n + (g.admitted ? g.visits : 0), 0);

/** Whether db/023 is applied (today's figures of /opd; the worker skips them before). */
export async function hasStdTodayTables(client) {
  const res = await client.query("SELECT to_regclass('wait.opd_std_today_day') IS NOT NULL AS ok");
  return res.rows[0]?.ok === true;
}

/**
 * Replaces today's provisional figures (db/023): every row of the tables
 * (they hold one day), then the day of aggregateStd(visits.map(stdVisitToday))
 * and the department names. closed = included visits with ovstost '99'.
 * Must run inside a transaction that holds LOCK_KEY.
 */
export async function writeStdToday(client, day, agg, departments, closed, spclty = null) {
  await writeStdNames(client, departments);
  // cascades to opd_std_today_group and (db/025) opd_std_today_spclty_day / _group
  await client.query("DELETE FROM opd_std_today_day");
  await client.query(
    "INSERT INTO opd_std_today_day (visit_date, ovst_visits, included, closed, computed_at) VALUES ($1::date, $2, $3, $4, now())",
    [day, agg.read, agg.included, closed],
  );
  const n = await insertStdGroups(client, "opd_std_today_group", day, agg.groups);
  // db/025: spclty = { agg: aggregateStdSpclty(visits.map(stdVisitToday)), names }
  if (spclty) {
    await writeSpcltyNames(client, spclty.names);
    await client.query(
      "INSERT INTO opd_std_today_spclty_day (visit_date, included, admitted, closed, computed_at) VALUES ($1::date, $2, $3, $4, now())",
      [day, spclty.agg.included, admittedOf(spclty.agg), spclty.agg.closed],
    );
    await insertSpcltyGroups(client, "opd_std_today_spclty_group", day, spclty.agg.groups);
  }
  return n;
}

const STD_CODE_OK = /^[0-9A-Za-z]{1,3}$/;

/** Upserts the kskdepartment names (only changed ones are touched). */
async function writeStdNames(client, departments) {
  const codeOk = STD_CODE_OK;
  const deps = [...departments].filter(([c]) => codeOk.test(c));
  if (deps.length > 0) {
    await client.query(
      `INSERT INTO opd_std_department (dep_code, dep_name, updated_at)
       SELECT x.c, x.n, now() FROM unnest($1::text[], $2::text[]) AS x(c, n)
       ON CONFLICT (dep_code) DO UPDATE SET dep_name = EXCLUDED.dep_name, updated_at = now()
         WHERE opd_std_department.dep_name IS DISTINCT FROM EXCLUDED.dep_name`,
      [deps.map(([c]) => c), deps.map(([, n]) => n.slice(0, 200))],
    );
  }
}

/** Inserts the groups of aggregateStd into opd_std_group (db/022) or opd_std_today_group (db/023): same columns. */
async function insertStdGroups(client, table, day, groups) {
  if (table !== "opd_std_group" && table !== "opd_std_today_group") throw new Error("insertStdGroups: unknown table");
  const g = groups.filter((x) => STD_CODE_OK.test(x.dep));
  if (g.length !== groups.length) throw new Error(`${table}: a department code is not 1-3 letters / digits`);
  if (g.length === 0) return 0;
  // column prefix per measure of STD_MEASURES (hosxp-opd-std.mjs)
  const prefix = { screen: "screen", doctor: "doctor", drug: "drug", total: "total", screenTime: "screen_time", doctorTime: "doctor_time" };
  const cols = STD_MEASURES.flatMap((m) => ["n", "sec", "neg"].map((x) => `${prefix[m]}_${x}`));
  const arrays = STD_MEASURES.flatMap((m) => ["n", "sec", "neg"].map((x) => g.map((r) => r[m][x])));
  const types = STD_MEASURES.flatMap(() => ["int[]", "bigint[]", "int[]"]);
  await client.query(
    `INSERT INTO ${table} (visit_date, period, dep_code, appt, lab_xray, offsite, visits, ${cols.join(", ")})
     SELECT $1::date, x.p, x.d, x.a, x.l, x.o, x.v, ${cols.map((c) => `x.${c}`).join(", ")}
       FROM unnest($2::text[], $3::text[], $4::boolean[], $5::boolean[], $6::boolean[], $7::int[],
                   ${types.map((t, i) => `$${i + 8}::${t}`).join(", ")})
            AS x(p, d, a, l, o, v, ${cols.join(", ")})`,
    [
      day,
      g.map((x) => x.period),
      g.map((x) => x.dep),
      g.map((x) => x.appt),
      g.map((x) => x.labXray),
      g.map((x) => x.offsite),
      g.map((x) => x.visits),
      ...arrays,
    ],
  );
  return g.length;
}

/** Upserts the spclty names (db/025; only changed ones are touched). */
async function writeSpcltyNames(client, names) {
  const list = [...names].filter(([c]) => STD_CODE_OK.test(c));
  if (list.length > 0) {
    await client.query(
      `INSERT INTO opd_std_spclty (spclty, name, updated_at)
       SELECT x.c, x.n, now() FROM unnest($1::text[], $2::text[]) AS x(c, n)
       ON CONFLICT (spclty) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
         WHERE opd_std_spclty.name IS DISTINCT FROM EXCLUDED.name`,
      [list.map(([c]) => c), list.map(([, n]) => n.slice(0, 200))],
    );
  }
}

/** Column prefix per measure of SPCLTY_MEASURES (hosxp-opd-std.mjs), db/025. */
const SPCLTY_PREFIX = {
  screen: "screen",
  doctor: "doctor",
  drug: "drug",
  total: "total",
  screenTime: "screen_time",
  doctorTime: "doctor_time",
  drugM: "drug_m",
  totalM: "total_m",
};

/** Inserts the groups of aggregateStdSpclty into opd_std_spclty_group or opd_std_today_spclty_group (db/025). */
export async function insertSpcltyGroups(client, table, day, groups) {
  if (table !== "opd_std_spclty_group" && table !== "opd_std_today_spclty_group") throw new Error("insertSpcltyGroups: unknown table");
  const g = groups.filter((x) => STD_CODE_OK.test(x.spclty));
  if (g.length !== groups.length) throw new Error(`${table}: a spclty code is not 1-3 letters / digits`);
  if (g.length === 0) return 0;
  const cols = SPCLTY_MEASURES.flatMap((m) => ["n", "sec", "neg"].map((x) => `${SPCLTY_PREFIX[m]}_${x}`));
  const arrays = SPCLTY_MEASURES.flatMap((m) => ["n", "sec", "neg"].map((x) => g.map((r) => r[m][x])));
  const types = SPCLTY_MEASURES.flatMap(() => ["int[]", "bigint[]", "int[]"]);
  const first = 10; // $1 day, $2..$9 the dimensions and visits
  await client.query(
    `INSERT INTO ${table} (visit_date, period, spclty, appt, lab_xray, special, admitted, delivery, visits, ${cols.join(", ")})
     SELECT $1::date, x.p, x.s, x.a, x.l, x.sp, x.ad, x.dl, x.v, ${cols.map((c) => `x.${c}`).join(", ")}
       FROM unnest($2::text[], $3::text[], $4::boolean[], $5::boolean[], $6::boolean[], $7::boolean[], $8::boolean[], $9::int[],
                   ${types.map((t, i) => `$${i + first}::${t}`).join(", ")})
            AS x(p, s, a, l, sp, ad, dl, v, ${cols.join(", ")})`,
    [
      day,
      g.map((x) => x.period),
      g.map((x) => x.spclty),
      g.map((x) => x.appt),
      g.map((x) => x.labXray),
      g.map((x) => x.special),
      g.map((x) => x.admitted),
      g.map((x) => x.delivery),
      g.map((x) => x.visits),
      ...arrays,
    ],
  );
  return g.length;
}

/** Whether db/024 is applied (the bottleneck of /opd; the worker skips it before). */
export async function hasBottleneckTables(client) {
  const res = await client.query("SELECT to_regclass('wait.opd_bottleneck_day') IS NOT NULL AS ok");
  return res.rows[0]?.ok === true;
}

/**
 * Replaces the bottleneck of today (db/024): every row of the tables (they
 * hold one day), then aggregateBottleneck() of the run (opd-bottleneck.mjs).
 * nowAt: HOSxP's clock of the run (ISO with offset). Must run inside a
 * transaction that holds LOCK_KEY.
 */
export async function writeBottleneck(client, day, nowAt, agg) {
  await client.query("DELETE FROM opd_bottleneck_day");
  await client.query(
    "INSERT INTO opd_bottleneck_day (visit_date, now_at, visits, joined, computed_at) VALUES ($1::date, $2::timestamptz, $3, $4, now())",
    [day, nowAt, agg.visits, agg.joined],
  );
  const r = agg.rows.filter((x) => x.scope === "" || STD_CODE_OK.test(x.scope));
  if (r.length > 0) {
    await client.query(
      `INSERT INTO opd_bottleneck_stage (visit_date, dep_code, stage, target_min, wip, wip_over, wip_age_p50, wip_age_p90,
                                         wip_age_max, wip_1h_ago, in_1h, out_1h, done_n, done_sec, done_neg, done_p50,
                                         done_p90, done_over, done_1h_n, done_1h_p50)
       SELECT $1::date, x.* FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[], $8::int[],
                                         $9::int[], $10::int[], $11::int[], $12::int[], $13::int[], $14::bigint[],
                                         $15::int[], $16::numeric[], $17::numeric[], $18::int[], $19::int[], $20::numeric[]) AS x`,
      [
        day,
        r.map((x) => x.scope),
        r.map((x) => x.stage),
        r.map((x) => x.target),
        r.map((x) => x.wip),
        r.map((x) => x.wipOver),
        r.map((x) => x.wipAgeP50),
        r.map((x) => x.wipAgeP90),
        r.map((x) => x.wipAgeMax),
        r.map((x) => x.wip1hAgo),
        r.map((x) => x.in1h),
        r.map((x) => x.out1h),
        r.map((x) => x.doneN),
        r.map((x) => Math.round(x.doneSec)),
        r.map((x) => x.doneNeg),
        r.map((x) => x.doneP50),
        r.map((x) => x.doneP90),
        r.map((x) => x.doneOver),
        r.map((x) => x.done1hN),
        r.map((x) => x.done1hP50),
      ],
    );
  }
  const h = agg.hourly;
  if (h.length > 0) {
    await client.query(
      `INSERT INTO opd_bottleneck_hourly (visit_date, stage, hour, in_n, out_n, wip_end, done_n, done_sec, done_p50, done_over)
       SELECT $1::date, x.* FROM unnest($2::text[], $3::smallint[], $4::int[], $5::int[], $6::int[], $7::int[],
                                         $8::bigint[], $9::numeric[], $10::int[]) AS x`,
      [
        day,
        h.map((x) => x.stage),
        h.map((x) => x.hour),
        h.map((x) => x.inN),
        h.map((x) => x.outN),
        h.map((x) => x.wipEnd),
        h.map((x) => x.doneN),
        h.map((x) => Math.round(x.doneSec)),
        h.map((x) => x.doneP50),
        h.map((x) => x.doneOver),
      ],
    );
  }
  return r.length;
}
