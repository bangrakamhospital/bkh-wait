// Per-day OPD aggregation rows and their PostgreSQL write, shared by
// scripts/sync-opd.mjs (live, every 5 min) and scripts/backfill-opd.mjs
// (one-time history). writeDay touches ONLY opd_hourly and opd_daily and
// must run inside a transaction that holds the advisory lock LOCK_KEY.

import { waitStats } from "./hosxp-opd.mjs";

export const LOCK_KEY = 72_517_086; // beds sync uses ...085, migrate ...084

/** Clinic set = clinics of the last 28 days + any clinic with a doctor exam in `visits`. */
export function clinicSetOf(clinics28, ...visitLists) {
  const set = new Set(clinics28.keys());
  for (const list of visitLists) for (const v of list) if (v.docDep && !v.er) set.add(v.docDep);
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
    };
  });
}

export async function writeDay(client, day, rows, finalize) {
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
  await client.query(
    `INSERT INTO opd_daily (visit_date, clinic_code, clinic_name, visits, seen, avg_wait, median_wait, p90_wait,
                            within60_pct, wait_minutes, finalized_at, updated_at,
                            screen_wait_minutes, screen_excluded, rx_wait_minutes, rx_excluded, seen_with_rx, segments_at)
     SELECT $1::date, x.c, x.name, x.v, x.s, x.avg, x.med, x.p90, x.w60,
            CASE WHEN x.waits = '' THEN '{}'::int[] ELSE string_to_array(x.waits, ',')::int[] END,
            CASE WHEN $2::boolean THEN now() END, now(),
            CASE WHEN x.sw = '' THEN '{}'::int[] ELSE string_to_array(x.sw, ',')::int[] END, x.sx,
            CASE WHEN x.rw = '' THEN '{}'::int[] ELSE string_to_array(x.rw, ',')::int[] END, x.rx, x.swr, now()
       FROM unnest($3::text[], $4::text[], $5::int[], $6::int[], $7::numeric[], $8::numeric[], $9::numeric[],
                   $10::numeric[], $11::text[], $12::text[], $13::int[], $14::text[], $15::int[], $16::int[])
            AS x(c, name, v, s, avg, med, p90, w60, waits, sw, sx, rw, rx, swr)
     ON CONFLICT (visit_date, clinic_code) DO UPDATE
       SET clinic_name = EXCLUDED.clinic_name, visits = EXCLUDED.visits, seen = EXCLUDED.seen,
           avg_wait = EXCLUDED.avg_wait, median_wait = EXCLUDED.median_wait, p90_wait = EXCLUDED.p90_wait,
           within60_pct = EXCLUDED.within60_pct, wait_minutes = EXCLUDED.wait_minutes,
           screen_wait_minutes = EXCLUDED.screen_wait_minutes, screen_excluded = EXCLUDED.screen_excluded,
           rx_wait_minutes = EXCLUDED.rx_wait_minutes, rx_excluded = EXCLUDED.rx_excluded,
           seen_with_rx = EXCLUDED.seen_with_rx, segments_at = EXCLUDED.segments_at,
           finalized_at = EXCLUDED.finalized_at, updated_at = now()
       WHERE opd_daily.finalized_at IS NULL`,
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
    ],
  );
  if (finalize) {
    // clinics with a row from an earlier run but no visit in the recount
    await client.query(
      `UPDATE opd_daily SET visits = 0, seen = 0, avg_wait = NULL, median_wait = NULL, p90_wait = NULL,
              within60_pct = NULL, wait_minutes = '{}', screen_wait_minutes = '{}', screen_excluded = 0,
              rx_wait_minutes = '{}', rx_excluded = 0, seen_with_rx = 0, segments_at = now(),
              finalized_at = now(), updated_at = now()
        WHERE visit_date = $1 AND finalized_at IS NULL`,
      [day],
    );
  } else {
    await client.query(
      "DELETE FROM opd_daily WHERE visit_date = $1 AND finalized_at IS NULL AND NOT (clinic_code = ANY($2::text[]))",
      [day, d.map((r) => r.clinic)],
    );
  }
}
