// HOSxP (MySQL/MariaDB, read-only) access for the sync worker
// (scripts/sync-hosxp.mjs). This is the ONLY place in bkh-wait that holds
// HOSxP SQL; the web app never connects to HOSxP — it reads the copies the
// worker writes to PostgreSQL. Aggregates only, with ONE exception:
// fetchBedOccupants() returns the HN per occupied bed, which the worker
// writes ONLY to the restricted table wait.bed_occupant (db/006; readable
// solely through the audited function wait.bed_occupants_for_ward). No AN,
// names or CID leave this module; HNs are never logged or printed.
//
// Definitions (verified with db-cli on 2026-11-26):
// - Active wards: `ward.ward_active = 'Y'`.
// - Physical beds: COUNT(bedno JOIN roomno ON roomno) per roomno.ward —
//   equals ward.bedcount for every active ward; ward.bedcount is the
//   fallback when a ward has no bedno rows.
// - Current inpatients: still admitted (STILL_ADMITTED: `ipt.dchdate IS
//   NULL`, or the recorded discharge date + time is still AHEAD of now) AND
//   `ipt.regdate >= CURDATE() - INTERVAL 180 DAY`. The day-surgery wards
//   (admit and discharge the same day, e.g. eye surgery) record the planned
//   discharge (date + time, e.g. this evening) in the morning, so the
//   patient lies in the bed all day with dchdate already set. Checked with
//   db-cli 2026-12-23: such stays were all set ahead of their discharge
//   time; no ipt row has a dchdate with a NULL dchtime. ipt.ward is the CURRENT
//   ward (updated on transfer; matches the last iptbedmove.nward).
//   Stale-admission cutoff: a handful of never-discharged rows from
//   2024-07 .. 2025-01 with ward NULL are data-entry leftovers; the longest
//   real stay in two years is 90 days. 180 days = 2x the longest real stay.
// - Beds in use: COUNT(DISTINCT iptadm.bedno) of current inpatients whose
//   bed belongs to their current ward (bedno -> roomno.ward = ipt.ward), so
//   a bed left over from another ward after a transfer is not counted.
//   bedno is unique, so the join adds no rows; iptadm has one row per AN.
//   Patients without a bed of their own = patients - beds in use (no bed
//   assigned, or several patients on one placeholder bed, e.g. Home Ward).
// - Admitted / discharged on day D: ipt.regdate / ipt.dchdate = D; the
//   board's "discharged today" counts only discharges already past, so a
//   patient is never both current and discharged (DB clock is
//   Asia/Bangkok, +07). Ward = ipt.ward (current / discharge ward), so a
//   patient transferred after admission counts in the new ward.
// - Patient days of day D (midnight census): admitted on or before D and
//   not discharged on or before D (dchdate IS NULL OR dchdate > D), same
//   180-day cutoff counted back from D.
// - Clinical department: ipt.spclty -> spclty.name.
// - Bed slots: every bedno of the ward (bedno JOIN roomno, roomno.ward),
//   ordered roomno, bed_order (NULLs last), bedno. bedno.bedname is empty
//   for every bed (checked 2026-11-26), so the bed name falls back to bedno.
// - Bed occupants: current inpatients (STILL_ADMITTED, 180-day cutoff) whose
//   iptadm.bedno belongs to their CURRENT ward (roomno.ward = ipt.ward) —
//   the same set as "beds in use". Patients without such a bed are only
//   counted (occupiedNoBed), never placed on a bed.
// - Well newborns do NOT occupy a bed (standard bed-occupancy rule, same
//   as bkh-kpi's ward box): a baby born here (ipt.ipt_admit_type_id = 4
//   "แรกเกิด"; NULL type before 2019 -> has an ipt_newborn row) shares the
//   mother's care and is left out of every census figure above (occupied,
//   beds in use, admitted / discharged, patient days, spclty, occupants).
//   A sick baby admitted in its own right is type 1 and IS counted.
//   Checked with db-cli 2026-12-11 (FY2569): 137 type-4 admissions, all
//   age 0-1 d with an ipt_newborn row (mother AN set in 135); 24 type-1
//   babies (age 3-26 d) without one. See NOT_WELL_NEWBORN.

//
// Query safety (this is a live hospital server; README "HOSxP query safety"):
// - A client that gives up, or is killed, does NOT stop its query on the
//   server. So the server must stop it: openHis() first sets
//   max_statement_time (MariaDB, seconds) for the session, reads it back,
//   and refuses to go on without it. It applies to prepared statements
//   (execute()) too. The limit is at most STATEMENT_SECONDS, well below the
//   client's CLIENT_TIMEOUT_MS, so the server normally stops first.
// - The client's own timer covers prepare + execute (the `timeout` option
//   of mysql2 covers only execute). After it fires, after a lost
//   connection or any other error that is not an ordinary server answer,
//   the connection is destroyed and never used again.
// - budgetMs limits the total query time of one connection.
// - close() never waits for a running query and never hangs.
// - Errors have `heavy` = true when HOSxP may be busy with our query
//   (timeout, killed query, lost connection, budget): do not just retry.
// - This code never sends KILL (the HOSxP account may only read): the
//   server limit is the ONLY thing that stops a statement on the server.
//   The client timeout and destroying the socket only protect this process.
// - After an ordinary server error (also 1969 statement timeout and 1317
//   KILL QUERY) the server has ended the statement and the session is
//   intact, so the connection may be used further; callers decide whether
//   to go on (scripts/sync-opd.mjs: only for the board of today).

import mysql from "mysql2/promise";

export const STALE_ADMISSION_DAYS = 180;
/**
 * SQL condition on `ipt i`: the patient is in the ward right now — not
 * discharged, or the recorded discharge (dchdate + dchtime) is later than
 * now (a planned discharge entered ahead, see the header). Never NULL: a
 * missing dchtime counts as 00:00 (discharged since midnight).
 */
export const STILL_ADMITTED = `(i.dchdate IS NULL
                 OR TIMESTAMP(i.dchdate, COALESCE(i.dchtime, '00:00:00')) > NOW())`;
/**
 * SQL condition on `ipt i`: the admission is NOT a well newborn (see the
 * header). The ipt_newborn lookup is by its primary key (eq_ref, 1 row).
 * Same rule as IS_NEWBORN in bkh-kpi src/lib/kpi/sql/overview-hosxp.ts.
 */
export const NOT_WELL_NEWBORN = `NOT (CASE WHEN i.ipt_admit_type_id IS NULL
                 THEN EXISTS (SELECT 1 FROM ipt_newborn nb WHERE nb.an = i.an)
                 ELSE i.ipt_admit_type_id = 4 END)`;
/** Highest (and default) limit of one statement, enforced by the server. */
export const STATEMENT_SECONDS = 20;
const CONNECT_TIMEOUT_MS = 10_000;
const CLIENT_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 2_000;
const ENV_KEYS = ["HIS_HOST", "HIS_PORT", "HIS_USER", "HIS_PASSWORD", "HIS_DATABASE"];

/** Thrown with a short code only; never carries host / user / password. */
export class SyncError extends Error {
  constructor(code, message = code, { heavy = false } = {}) {
    super(message);
    this.name = "SyncError";
    this.code = code;
    this.heavy = heavy;
  }
}

function hisConfig() {
  const env = process.env;
  const missing = ENV_KEYS.filter((k) => !env[k]);
  // Variable NAMES only, never values.
  if (missing.length) throw new SyncError("HIS_NOT_CONFIGURED", `missing env: ${missing.join(", ")}`);
  const port = Number(env.HIS_PORT);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new SyncError("HIS_NOT_CONFIGURED", "HIS_PORT is invalid");
  return {
    host: env.HIS_HOST,
    port,
    user: env.HIS_USER,
    password: env.HIS_PASSWORD,
    database: env.HIS_DATABASE,
  };
}

/** Rejects after `ms`. It does not stop the work: the caller must destroy the connection. */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new SyncError("HIS_CLIENT_TIMEOUT", "HOSxP did not answer in time", { heavy: true })),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Closes the socket at once (destroy() of mysql2 only half-closes it, which can keep the process running). */
function destroyConnection(conn) {
  const stream = conn.connection?.stream;
  try {
    conn.destroy();
  } catch {
    // the socket is closed below
  }
  stream?.destroy?.();
}

/** Session setup. Throws unless the statement time limit is really in force. */
async function setUpSession(conn, statementSeconds) {
  try {
    await conn.query(`SET SESSION max_statement_time = ${statementSeconds}`);
  } catch (err) {
    // 1193 unknown system variable (MySQL has no max_statement_time)
    if (err?.errno === 1193) throw new SyncError("HIS_NO_STATEMENT_LIMIT", "HOSxP server has no max_statement_time");
    throw err;
  }
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const [rows] = await conn.query("SELECT @@SESSION.max_statement_time AS seconds");
  const seconds = rows?.[0]?.seconds ?? null;
  if (seconds === null || Number(seconds) !== statementSeconds) {
    throw new SyncError("HIS_NO_STATEMENT_LIMIT", "max_statement_time is not in force");
  }
}

/** A failed query -> SyncError with a short code. Never carries SQL, parameters or the server's message. */
function queryError(err) {
  if (err instanceof SyncError) return err;
  const text = "HOSxP query failed";
  switch (err?.errno) {
    case 1969: // ER_STATEMENT_TIMEOUT (mysql2 has no name for it)
      return new SyncError("HIS_STATEMENT_TIMEOUT", text, { heavy: true });
    case 1317: // ER_QUERY_INTERRUPTED: KILL QUERY
    case 1927: // ER_CONNECTION_KILLED
      return new SyncError("HIS_QUERY_KILLED", text, { heavy: true });
    default:
      return new SyncError(`HIS_${errCode(err)}`, text, { heavy: !isServerAnswer(err) });
  }
}

/** An ordinary error answer of the server, after which the connection can still be used. */
function isServerAnswer(err) {
  return Number.isInteger(err?.errno) && err.errno > 0 && !err.fatal && err.errno !== 1927;
}

/**
 * One read-only HOSxP connection (header "Query safety"; also SET SESSION
 * TRANSACTION READ ONLY, and the DB account should be SELECT-only as well).
 * statementSeconds: 1..STATEMENT_SECONDS. budgetMs: total query time.
 * clientTimeoutMs / closeTimeoutMs are for tests.
 */
export async function openHis({
  statementSeconds = STATEMENT_SECONDS,
  budgetMs = 120_000,
  clientTimeoutMs = CLIENT_TIMEOUT_MS,
  closeTimeoutMs = CLOSE_TIMEOUT_MS,
} = {}) {
  if (!Number.isInteger(statementSeconds) || statementSeconds < 1 || statementSeconds > STATEMENT_SECONDS) {
    throw new SyncError("HIS_NOT_CONFIGURED", "statementSeconds is invalid");
  }
  let conn;
  let closed = false;
  const kill = () => {
    closed = true;
    destroyConnection(conn);
  };
  try {
    conn = await mysql.createConnection({
      ...hisConfig(),
      connectTimeout: CONNECT_TIMEOUT_MS,
      charset: "utf8mb4_unicode_ci",
      timezone: "+07:00",
      dateStrings: true,
      namedPlaceholders: true,
      multipleStatements: false,
      decimalNumbers: true,
    });
    // a connection that is lost between two queries (an 'error' event
    // without a listener would stop the process)
    conn.on("error", kill);
    await withTimeout(setUpSession(conn, statementSeconds), clientTimeoutMs);
  } catch (err) {
    if (conn) kill();
    if (err instanceof SyncError) throw err;
    throw new SyncError(`HIS_${errCode(err)}`, "HOSxP connection failed");
  }
  let usedMs = 0;
  return {
    async query(sql, params = {}) {
      if (closed) throw new SyncError("HIS_CONNECTION_CLOSED", "HOSxP connection is closed", { heavy: true });
      if (usedMs >= budgetMs) throw new SyncError("HIS_BUDGET", "HOSxP time budget used up", { heavy: true });
      const start = performance.now();
      try {
        const [rows] = await withTimeout(conn.execute({ sql }, params), clientTimeoutMs);
        return rows;
      } catch (err) {
        if (!isServerAnswer(err)) kill();
        throw queryError(err);
      } finally {
        usedMs += performance.now() - start;
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await withTimeout(conn.end(), closeTimeoutMs);
        // let the server close the socket, but do not wait for it
        setTimeout(() => destroyConnection(conn), closeTimeoutMs).unref();
      } catch {
        destroyConnection(conn);
      }
    },
  };
}

export function errCode(err) {
  const c = err && typeof err === "object" && "code" in err ? String(err.code) : "";
  return /^[A-Z0-9_]{1,40}$/.test(c) ? c : "ERROR";
}

const num = (v) => Number(v ?? 0);

/** DB clock: today (YYYY-MM-DD, +07) and now. */
export async function fetchClock(his) {
  const [r] = await his.query("SELECT CURDATE() AS today, NOW() AS now");
  return { today: String(r.today), now: String(r.now) };
}

/** Active wards with physical beds (bedno/roomno), else ward.bedcount. */
export async function fetchActiveWards(his) {
  const rows = await his.query(
    `SELECT w.ward AS ward_code, w.name AS ward_name, w.bedcount,
            (SELECT COUNT(*) FROM bedno b JOIN roomno r ON r.roomno = b.roomno
              WHERE r.ward = w.ward) AS physical_beds
       FROM ward w
      WHERE w.ward_active = 'Y'
      ORDER BY w.ward`,
  );
  return rows.map((r) => ({
    wardCode: String(r.ward_code),
    wardName: (r.ward_name ?? "").trim() || `Ward ${r.ward_code}`,
    beds: num(r.physical_beds) > 0 ? num(r.physical_beds) : Math.max(num(r.bedcount), 0),
  }));
}

/** All clinical departments (spclty code -> name). */
export async function fetchSpclty(his) {
  const rows = await his.query("SELECT spclty AS code, name FROM spclty ORDER BY spclty");
  return rows
    .filter((r) => r.code !== null && String(r.code).trim() !== "")
    .map((r) => ({ code: String(r.code), name: (r.name ?? "").trim() || `แผนก ${r.code}` }));
}

/** Current census per ward (right now). */
export async function fetchWardCensus(his) {
  const rows = await his.query(
    `SELECT i.ward AS ward_code,
            SUM(${STILL_ADMITTED}) AS occupied,
            COUNT(DISTINCT CASE WHEN ${STILL_ADMITTED} AND r.ward = i.ward THEN a.bedno END) AS beds_in_use,
            COALESCE(SUM(i.regdate = CURDATE()), 0) AS admitted_today,
            COALESCE(SUM(i.dchdate <=> CURDATE() AND NOT ${STILL_ADMITTED}), 0) AS discharged_today
       FROM ipt i
       LEFT JOIN iptadm a ON a.an = i.an
       LEFT JOIN bedno b ON b.bedno = a.bedno
       LEFT JOIN roomno r ON r.roomno = b.roomno
      WHERE i.regdate >= CURDATE() - INTERVAL :staleDays DAY
        AND (i.dchdate IS NULL OR i.dchdate >= CURDATE() OR i.regdate = CURDATE())
        AND i.ward IS NOT NULL
        AND ${NOT_WELL_NEWBORN}
      GROUP BY i.ward`,
    { staleDays: STALE_ADMISSION_DAYS },
  );
  const out = new Map();
  for (const r of rows) {
    if (r.ward_code === null) continue;
    const occupied = num(r.occupied);
    out.set(String(r.ward_code), {
      occupied,
      // never more beds in use than patients
      bedsInUse: Math.min(num(r.beds_in_use), occupied),
      admittedToday: num(r.admitted_today),
      dischargedToday: num(r.discharged_today),
    });
  }
  return out;
}

/** Current patients per ward x spclty. */
export async function fetchSpcltyCensus(his) {
  const rows = await his.query(
    `SELECT i.ward AS ward_code, i.spclty AS spclty_code, COUNT(*) AS occupied
       FROM ipt i
      WHERE ${STILL_ADMITTED}
        AND i.regdate >= CURDATE() - INTERVAL :staleDays DAY
        AND i.ward IS NOT NULL
        AND ${NOT_WELL_NEWBORN}
      GROUP BY i.ward, i.spclty`,
    { staleDays: STALE_ADMISSION_DAYS },
  );
  return rows.map((r) => ({
    wardCode: String(r.ward_code),
    // "" = no spclty recorded (shown as "ไม่ระบุ")
    spcltyCode: r.spclty_code === null ? "" : String(r.spclty_code),
    occupied: num(r.occupied),
  }));
}

/**
 * Admitted / discharged / patient days (midnight census) of day `date`
 * (YYYY-MM-DD) per ward. Date-based, so it can be re-run for a past day.
 */
export async function fetchDayStats(his, date) {
  const rows = await his.query(
    `SELECT i.ward AS ward_code,
            SUM(i.regdate = :d) AS admitted,
            SUM(i.dchdate <=> :d) AS discharged,
            SUM(i.dchdate IS NULL OR i.dchdate > :d) AS patient_days
       FROM ipt i
      WHERE i.ward IS NOT NULL
        AND ${NOT_WELL_NEWBORN}
        AND i.regdate BETWEEN DATE_SUB(:d, INTERVAL :staleDays DAY) AND :d
        AND (i.dchdate IS NULL OR i.dchdate >= :d)
      GROUP BY i.ward`,
    { d: date, staleDays: STALE_ADMISSION_DAYS },
  );
  const out = new Map();
  for (const r of rows) {
    out.set(String(r.ward_code), {
      admitted: num(r.admitted),
      discharged: num(r.discharged),
      patientDays: num(r.patient_days),
    });
  }
  return out;
}

/**
 * Most frequent ipt.spclty per ward over the last 365 days — the fallback
 * department of wards without a ward_config row.
 */
export async function fetchDominantSpclty(his) {
  const rows = await his.query(
    `SELECT i.ward AS ward_code, i.spclty AS spclty_code, COUNT(*) AS n
       FROM ipt i
      WHERE i.regdate >= CURDATE() - INTERVAL 365 DAY
        AND i.ward IS NOT NULL AND i.spclty IS NOT NULL AND i.spclty <> ''
      GROUP BY i.ward, i.spclty`,
  );
  const best = new Map();
  for (const r of rows) {
    const n = num(r.n);
    const cur = best.get(String(r.ward_code));
    if (!cur || n > cur.n) best.set(String(r.ward_code), { n, spcltyCode: String(r.spclty_code) });
  }
  return new Map([...best].map(([k, v]) => [k, v.spcltyCode]));
}

/**
 * Physical beds of the active wards, in HOSxP order (public: no patient
 * data). Callers drop virtual wards.
 */
export async function fetchBedSlots(his) {
  const rows = await his.query(
    `SELECT r.ward AS ward_code, b.bedno, b.bedname, b.roomno, r.name AS room_name
       FROM bedno b
       JOIN roomno r ON r.roomno = b.roomno
       JOIN ward w ON w.ward = r.ward AND w.ward_active = 'Y'
      ORDER BY r.ward, r.roomno, b.bed_order IS NULL, b.bed_order, b.bedno`,
  );
  return rows
    .filter((r) => r.bedno !== null && String(r.bedno).trim() !== "")
    .map((r) => {
      const bedno = String(r.bedno).trim();
      return {
        wardCode: String(r.ward_code),
        bedno,
        bedName: (r.bedname ?? "").trim() || bedno,
        roomNo: r.roomno === null ? null : String(r.roomno),
        roomName: (r.room_name ?? "").trim() || null,
      };
    });
}

/**
 * RESTRICTED: current inpatient per bed (ward, bedno, HN, admit date,
 * spclty). Only for wait.bed_occupant; never log or print the result.
 * One row per AN (iptadm has one row per AN).
 */
export async function fetchBedOccupants(his) {
  const rows = await his.query(
    `SELECT i.ward AS ward_code, a.bedno, i.hn, i.regdate, i.spclty AS spclty_code
       FROM ipt i
       JOIN iptadm a ON a.an = i.an
       JOIN bedno b ON b.bedno = a.bedno
       JOIN roomno r ON r.roomno = b.roomno
      WHERE ${STILL_ADMITTED}
        AND i.regdate >= CURDATE() - INTERVAL :staleDays DAY
        AND i.ward IS NOT NULL
        AND ${NOT_WELL_NEWBORN}
        AND r.ward = i.ward
        AND i.hn IS NOT NULL AND i.hn <> ''`,
    { staleDays: STALE_ADMISSION_DAYS },
  );
  return rows.map((r) => ({
    wardCode: String(r.ward_code),
    bedno: String(r.bedno).trim(),
    hn: String(r.hn).trim(),
    admitDate: String(r.regdate).slice(0, 10),
    spcltyCode: r.spclty_code === null || String(r.spclty_code).trim() === "" ? null : String(r.spclty_code),
  }));
}
