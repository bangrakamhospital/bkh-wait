import "server-only";

import type { Queryable } from "@/lib/db/pg";

import { monthsOf, resolveLabPeriod, parseTab, single, type LabParams } from "./period";
import { loadLabQuality } from "./quality-read";
import { buildHeatmap, buildKpis, histMedian, histN, histPercentile, histWithin, isSmall, pct, pttypeGroupOf, PTTYPE_GROUPS, OTHER_PTTYPE_GROUP, toHistogram, type RangeSums } from "./stats";
import {
  LAB_DEPTS,
  LAB_ITEM_ROWS,
  LAB_TAT_TARGET_MIN,
  LAB_TEST_GROUPS,
  type Histogram,
  type LabCode,
  type LabDashboard,
  type LabDept,
  type LabFormRow,
  type LabIncomeGroup,
  type LabItemRow,
  type LabMonth,
  type LabResult,
  type LabTatRow,
} from "./types";

/**
 * The ONE read path of the lab dashboard (db/026). Read-only; constants and
 * $n parameters only (no input in the SQL text). The caller passes one
 * snapshot transaction (dashboard.ts), tests pass PGlite (test/lab-db.test.mjs).
 */

const asDept = (v: string): LabDept => (LAB_DEPTS.includes(v as LabDept) ? (v as LabDept) : "OPD");
const zeroDepts = (): Record<LabDept, number> => ({ OPD: 0, IPD: 0, ER: 0 });

/** First / last computed day; null when db/026 is not applied or nothing is computed. */
export async function readLabLimits(db: Queryable): Promise<{ minDate: string; maxDate: string } | null> {
  const [ok] = await db.query<{ ok: boolean }>("SELECT to_regclass('wait.lab_day') IS NOT NULL AS ok");
  if (!ok?.ok) return null;
  const [row] = await db.query<{ min_day: string | null; max_day: string | null }>(
    "SELECT min(day)::text AS min_day, max(day)::text AS max_day FROM lab_day",
  );
  return row?.min_day && row.max_day ? { minDate: row.min_day, maxDate: row.max_day } : null;
}

/** Histogram rows of from..to per department and test group (only ALL when allOnly). */
async function loadHist(db: Queryable, from: string, to: string, allOnly: boolean): Promise<Map<string, Histogram>> {
  const rows = await db.query<{ dept: string; test_group: string; m: number; c: number }>(
    `SELECT t.dept, t.test_group, u.m, sum(u.c)::int AS c
       FROM lab_day_tat t
       CROSS JOIN LATERAL unnest(t.minutes, t.counts) AS u(m, c)
      WHERE t.day BETWEEN $1::date AND $2::date AND (NOT $3::boolean OR t.test_group = 'ALL')
      GROUP BY 1, 2, 3`,
    [from, to, allOnly],
  );
  const grouped = new Map<string, { m: number; c: number }[]>();
  for (const r of rows) {
    const k = `${r.dept}|${r.test_group}`;
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k)!.push({ m: Number(r.m), c: Number(r.c) });
  }
  return new Map([...grouped].map(([k, v]) => [k, toHistogram(v)]));
}

/** Totals of from..to for the KPI cards. */
async function loadRangeSums(db: Queryable, from: string, to: string, hist: Map<string, Histogram>): Promise<RangeSums> {
  const [r] = await db.query<{ days: number; orders: number; items: number; aborted: number; critical: number; abnormal: number; resulted: number }>(
    `SELECT (SELECT count(*) FROM lab_day WHERE day BETWEEN $1::date AND $2::date)::int AS days,
            v.orders, v.items, a.aborted, i.critical, i.abnormal, i.resulted
       FROM (SELECT coalesce(sum(orders), 0)::int AS orders, coalesce(sum(items), 0)::int AS items
               FROM lab_day_volume WHERE day BETWEEN $1::date AND $2::date) v,
            (SELECT coalesce(sum(orders), 0)::int AS aborted FROM lab_day_abort WHERE day BETWEEN $1::date AND $2::date) a,
            (SELECT coalesce(sum(critical), 0)::int AS critical, coalesce(sum(abnormal), 0)::int AS abnormal,
                    coalesce(sum(resulted), 0)::int AS resulted
               FROM lab_day_item WHERE day BETWEEN $1::date AND $2::date) i`,
    [from, to],
  );
  const allHist = Object.fromEntries(LAB_DEPTS.map((d) => [d, hist.get(`${d}|ALL`) ?? []])) as Record<LabDept, Histogram>;
  return {
    days: Number(r.days),
    orders: Number(r.orders),
    items: Number(r.items),
    allHist,
    aborted: Number(r.aborted),
    critical: Number(r.critical),
    abnormal: Number(r.abnormal),
    resulted: Number(r.resulted),
  };
}

async function loadLabels(db: Queryable): Promise<Map<string, Map<number, string>>> {
  const rows = await db.query<{ kind: string; code: number; name: string }>("SELECT kind, code, name FROM lab_label");
  const out = new Map<string, Map<number, string>>();
  for (const r of rows) {
    if (!out.has(r.kind)) out.set(r.kind, new Map());
    out.get(r.kind)!.set(Number(r.code), r.name);
  }
  return out;
}

/** Monthly series of the fiscal year part from..to. */
async function loadMonths(db: Queryable, from: string, to: string): Promise<LabMonth[]> {
  const params = [from, to];
  const bucket = "to_char(day, 'YYYY-MM')";
  const [days, vol, tat, aborts, items, income] = await Promise.all([
    db.query<{ m: string; n: number }>(`SELECT ${bucket} AS m, count(*)::int AS n FROM lab_day WHERE day BETWEEN $1::date AND $2::date GROUP BY 1`, params),
    db.query<{ m: string; dept: string; orders: number; items: number }>(
      `SELECT ${bucket} AS m, dept, sum(orders)::int AS orders, sum(items)::int AS items
         FROM lab_day_volume WHERE day BETWEEN $1::date AND $2::date GROUP BY 1, 2`,
      params,
    ),
    db.query<{ m: string; w: number; n: number }>(
      `SELECT to_char(t.day, 'YYYY-MM') AS m, coalesce(sum(u.c) FILTER (WHERE u.m <= $3), 0)::int AS w, coalesce(sum(u.c), 0)::int AS n
         FROM lab_day_tat t
         CROSS JOIN LATERAL unnest(t.minutes, t.counts) AS u(m, c)
        WHERE t.day BETWEEN $1::date AND $2::date AND t.dept = 'OPD' AND t.test_group = 'ALL'
        GROUP BY 1`,
      [from, to, LAB_TAT_TARGET_MIN.OPD],
    ),
    db.query<{ m: string; abort_type: number; orders: number }>(
      `SELECT ${bucket} AS m, abort_type, sum(orders)::int AS orders FROM lab_day_abort WHERE day BETWEEN $1::date AND $2::date GROUP BY 1, 2`,
      params,
    ),
    db.query<{ m: string; critical: number; abnormal: number; resulted: number }>(
      `SELECT ${bucket} AS m, sum(critical)::int AS critical, sum(abnormal)::int AS abnormal, sum(resulted)::int AS resulted
         FROM lab_day_item WHERE day BETWEEN $1::date AND $2::date GROUP BY 1`,
      params,
    ),
    db.query<{ m: string; ipd: boolean; amount: number }>(
      `SELECT ${bucket} AS m, ipd, sum(amount)::float8 AS amount FROM lab_day_income WHERE day BETWEEN $1::date AND $2::date GROUP BY 1, 2`,
      params,
    ),
  ]);
  const map = new Map<string, LabMonth>(
    monthsOf(from, to).map((key) => [
      key,
      {
        key,
        days: 0,
        orders: zeroDepts(),
        items: 0,
        opdN: 0,
        opdWithin: 0,
        aborted: {},
        abortedTotal: 0,
        critical: 0,
        abnormal: 0,
        resulted: 0,
        incomeOpd: 0,
        incomeIpd: 0,
      },
    ]),
  );
  for (const r of days) if (map.has(r.m)) map.get(r.m)!.days = Number(r.n);
  for (const r of vol) {
    const m = map.get(r.m);
    if (!m) continue;
    m.orders[asDept(r.dept)] += Number(r.orders);
    m.items += Number(r.items);
  }
  for (const r of tat) {
    const m = map.get(r.m);
    if (!m) continue;
    m.opdN = Number(r.n);
    m.opdWithin = Number(r.w);
  }
  for (const r of aborts) {
    const m = map.get(r.m);
    if (!m) continue;
    const k = String(r.abort_type);
    m.aborted[k] = (m.aborted[k] ?? 0) + Number(r.orders);
    m.abortedTotal += Number(r.orders);
  }
  for (const r of items) {
    const m = map.get(r.m);
    if (!m) continue;
    m.critical = Number(r.critical);
    m.abnormal = Number(r.abnormal);
    m.resulted = Number(r.resulted);
  }
  for (const r of income) {
    const m = map.get(r.m);
    if (!m) continue;
    if (r.ipd) m.incomeIpd += Number(r.amount);
    else m.incomeOpd += Number(r.amount);
  }
  return [...map.values()];
}

/** TAT table of a range: every test group with data, per department. */
async function loadTat(db: Queryable, from: string, to: string, hist: Map<string, Histogram>): Promise<LabTatRow[]> {
  const rows = await db.query<{ dept: string; test_group: string; eligible: number; n: number; dropped: number; clamped: number }>(
    `SELECT dept, test_group, sum(eligible)::int AS eligible, sum(n)::int AS n, sum(dropped)::int AS dropped, sum(clamped)::int AS clamped
       FROM lab_day_tat WHERE day BETWEEN $1::date AND $2::date GROUP BY 1, 2`,
    [from, to],
  );
  const byKey = new Map(rows.map((r) => [`${r.dept}|${r.test_group}`, r]));
  const out: LabTatRow[] = [];
  for (const g of LAB_TEST_GROUPS) {
    for (const dept of LAB_DEPTS) {
      const r = byKey.get(`${dept}|${g.code}`);
      if (!r) continue;
      const h = hist.get(`${dept}|${g.code}`) ?? [];
      const n = histN(h);
      const suppressed = isSmall(n);
      const target = LAB_TAT_TARGET_MIN[dept];
      out.push({
        group: g.code,
        label: g.label,
        dept,
        target,
        eligible: Number(r.eligible),
        n,
        dropped: Number(r.dropped),
        clamped: Number(r.clamped),
        median: suppressed ? null : histMedian(h),
        p90: suppressed ? null : histPercentile(h, 0.9),
        withinPct: suppressed ? null : pct(histWithin(h, target), n),
        suppressed,
      });
    }
  }
  return out;
}

/** Everything of the dashboard from one consistent read (db: a snapshot transaction). */
export async function loadLabDashboard(db: Queryable, params: LabParams): Promise<LabResult> {
  const limits = await readLabLimits(db);
  if (!limits) return { status: "empty", message: "ยังไม่มีข้อมูลห้องปฏิบัติการ (ระบบจะดึงข้อมูลจาก HOSxP ของวันที่ผ่านมาแล้วโดยอัตโนมัติ)" };
  const { period, notice } = resolveLabPeriod(params, limits.minDate, limits.maxDate);
  const tab = parseTab(single(params.tab));
  const { from, to, fyFrom, fyTo } = period;

  const [histP, histFy, labels, months] = await Promise.all([
    loadHist(db, from, to, false),
    loadHist(db, fyFrom, fyTo, true),
    loadLabels(db),
    loadMonths(db, fyFrom, fyTo),
  ]);
  const [sumsP, sumsFy, tat] = await Promise.all([
    loadRangeSums(db, from, to, histP),
    loadRangeSums(db, fyFrom, fyTo, histFy),
    loadTat(db, from, to, histP),
  ]);
  const quality = tab === "quality" ? await loadLabQuality(db, period) : null;
  const p = [from, to];
  const [hours, forms, itemRows, abortRows, reasonRows, incomeRows, computed] = await Promise.all([
    db.query<{ day: string; recv_hours: number[] }>("SELECT day::text AS day, recv_hours FROM lab_day WHERE day BETWEEN $1::date AND $2::date", p),
    db.query<{ form_id: number; dept: string; orders: number; items: number }>(
      `SELECT form_id, dept, sum(orders)::int AS orders, sum(items)::int AS items
         FROM lab_day_volume WHERE day BETWEEN $1::date AND $2::date GROUP BY 1, 2`,
      p,
    ),
    db.query<{ item_code: number; items: number; resulted: number; abnormal: number; critical: number }>(
      `SELECT item_code, sum(items)::int AS items, sum(resulted)::int AS resulted, sum(abnormal)::int AS abnormal, sum(critical)::int AS critical
         FROM lab_day_item WHERE day BETWEEN $1::date AND $2::date
        GROUP BY 1 HAVING sum(abnormal) > 0 OR sum(critical) > 0
        ORDER BY sum(critical) DESC, sum(abnormal) DESC, sum(items) DESC, 1
        LIMIT ${LAB_ITEM_ROWS}`,
      p,
    ),
    db.query<{ abort_type: number; orders: number }>(
      "SELECT abort_type, sum(orders)::int AS orders FROM lab_day_abort WHERE day BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY 1",
      p,
    ),
    db.query<{ reason_type: number; orders: number; items: number }>(
      "SELECT reason_type, sum(orders)::int AS orders, sum(items)::int AS items FROM lab_day_reason WHERE day BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY 1",
      p,
    ),
    db.query<{ ipd: boolean; hipdata: string; items: number; amount: number }>(
      `SELECT ipd, hipdata, sum(items)::int AS items, sum(amount)::float8 AS amount
         FROM lab_day_income WHERE day BETWEEN $1::date AND $2::date GROUP BY 1, 2`,
      p,
    ),
    db.query<{ at: string | null }>("SELECT max(computed_at) AS at FROM lab_day WHERE day BETWEEN $1::date AND $2::date", [fyFrom, fyTo]),
  ]);

  const name = (kind: string, code: number, fallback: string) => labels.get(kind)?.get(code) ?? fallback;

  // abort types: every type of the table plus any code seen in the data
  const abortCodes = new Set<number>([...(labels.get("abort")?.keys() ?? [])]);
  for (const m of months) for (const k of Object.keys(m.aborted)) abortCodes.add(Number(k));
  for (const r of abortRows) abortCodes.add(Number(r.abort_type));
  const abortTypes: LabCode[] = [...abortCodes]
    .sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b))
    .map((code) => ({ code, name: code === 0 ? "ไม่ระบุเหตุผล" : name("abort", code, `ประเภท ${code}`) }));

  const formMap = new Map<number, LabFormRow>();
  for (const r of forms) {
    const id = Number(r.form_id);
    let f = formMap.get(id);
    if (!f) formMap.set(id, (f = { formId: id, name: id === 0 ? "ไม่ระบุฟอร์ม" : name("form", id, `ฟอร์ม ${id}`), orders: zeroDepts(), total: 0, items: 0 }));
    f.orders[asDept(r.dept)] += Number(r.orders);
    f.total += Number(r.orders);
    f.items += Number(r.items);
  }

  const itemsPeriod: LabItemRow[] = itemRows.map((r) => {
    const abnormal = Number(r.abnormal);
    const critical = Number(r.critical);
    const hideAbn = isSmall(abnormal);
    return {
      code: Number(r.item_code),
      name: name("item", Number(r.item_code), `รายการ ${r.item_code}`),
      items: Number(r.items),
      resulted: Number(r.resulted),
      abnormal: hideAbn ? null : abnormal,
      critical: isSmall(critical) ? null : critical,
      abnormalPct: hideAbn ? null : pct(abnormal, Number(r.resulted)),
    };
  });

  const groups = new Map<string, LabIncomeGroup>(
    [...PTTYPE_GROUPS, OTHER_PTTYPE_GROUP].map((g) => [g.code, { code: g.code, name: g.name, opd: 0, ipd: 0, total: 0, items: 0 }]),
  );
  for (const r of incomeRows) {
    const g = groups.get(pttypeGroupOf(r.hipdata).code)!;
    const amount = Number(r.amount);
    if (r.ipd) g.ipd += amount;
    else g.opd += amount;
    g.total += amount;
    g.items += Number(r.items);
  }
  const incomeGroups = [...groups.values()].filter((g) => g.items > 0).sort((a, b) => b.total - a.total);
  const round2 = (v: number) => Math.round(v * 100) / 100;

  const data: LabDashboard = {
    period,
    tab,
    minDate: limits.minDate,
    maxDate: limits.maxDate,
    computedAt: computed[0]?.at ? new Date(computed[0].at).toISOString() : null,
    kpis: { period: buildKpis(sumsP, LAB_TAT_TARGET_MIN.OPD), fy: buildKpis(sumsFy, LAB_TAT_TARGET_MIN.OPD) },
    months,
    abortTypes,
    tat,
    heatmap: buildHeatmap(hours.map((h) => ({ day: h.day, hours: (h.recv_hours ?? []).map(Number) }))),
    forms: [...formMap.values()].sort((a, b) => b.total - a.total),
    abortsPeriod: abortTypes
      .map((t) => ({ ...t, orders: Number(abortRows.find((r) => Number(r.abort_type) === t.code)?.orders ?? 0) }))
      .filter((t) => t.orders > 0),
    reasons: reasonRows.map((r) => ({
      code: Number(r.reason_type),
      name: name("reason", Number(r.reason_type), `เหตุผล ${r.reason_type}`),
      orders: Number(r.orders),
      items: Number(r.items),
    })),
    itemsPeriod,
    income: {
      groups: incomeGroups.map((g) => ({ ...g, opd: round2(g.opd), ipd: round2(g.ipd), total: round2(g.total) })),
      opd: round2(incomeGroups.reduce((n, g) => n + g.opd, 0)),
      ipd: round2(incomeGroups.reduce((n, g) => n + g.ipd, 0)),
      total: round2(incomeGroups.reduce((n, g) => n + g.total, 0)),
    },
    quality,
  };
  return { status: "ok", data, notice };
}
