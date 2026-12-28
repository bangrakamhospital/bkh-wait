# bkh-wait — bed board / refer-back / OPD waiting

Bed-occupancy and waiting dashboard for Bangrakam hospital (hospcode 11252).
The regional hospital sees, per ward and department, how many beds are free
so it can refer patients back, and files refer-back requests that Bangrakam
staff accept / admit. A machine API sends daily bed census to the central /
regional level. The OPD board (`/opd`) shows, per clinic, how long
patients wait from registration to the doctor (การรอคอยการพบแพทย์แต่ละแผนก).

- Next.js 16 (App Router), React 19, TypeScript, Tailwind v4
- **PostgreSQL** `bkh_wait`, schema `wait`: the ONLY database the web app
  talks to — `src/lib/db/pg.ts`, `db/`
- **HOSxP** (MySQL, read-only) is read ONLY by the sync workers
  `scripts/sync-hosxp.mjs` (beds, cron every 5 min) and `scripts/sync-opd.mjs`
  (OPD waits, cron every 5 min 06:00-20:55), which have their own env file
  `.env.sync`, and by the one-time, hand-run `scripts/backfill-opd.mjs` (OPD
  history, same env file), plus `scripts/sync-lab.mjs` (lab aggregates, cron hourly)
  and the hand-run `scripts/backfill-lab.mjs`. The web app has no HOSxP credentials.
- API contract: [`docs/api.md`](docs/api.md); shared types: `src/lib/beds/types.ts`,
  `src/lib/opd/types.ts`, `src/lib/opd/waiter-types.ts` and
  `src/lib/opd/origin-types.ts` (both restricted)

Only aggregate counts leave the server (refer-back requests carry a case
reference of the sending hospital, 13-digit IDs are rejected). The ONLY
patient identifier kept is the **HN**, in two restricted tables, both with
the same model:
- **HN per occupied bed** (`wait.bed_occupant`, db/006) for the 3D bed
  scene: staff tap a bed and see the HN (`GET /api/beds/occupants`,
  function `wait.bed_occupants_for_ward`, audit action `view_hn`).
- **HN + queue number of today's OPD waiters** (`wait.opd_waiter`, db/010)
  for the /opd clinic table: staff click a clinic's waiting count or
  longest wait and see who is waiting, longest first, where they are now
  and whether they wait for a lab result / have an X-ray (`GET /api/opd/waiters`, function
  `wait.opd_waiters_for_clinic`, audit action `opd_waiter.view`).

Both are written only by the sync workers (write-only for role
`bkh_wait_sync`), readable only by logged-in `staff` / `admin`; the app's
database role cannot SELECT the tables and goes through the `SECURITY
DEFINER` function, which writes an `audit_log` row for every view. Never
in the public board, the central API, logs or browser storage. No VN, AN,
names, CID, address or phone are stored anywhere.

**OPD figures by origin department** (`ovst.main_dep`, db/012) are
aggregates without HN, but they are restricted too: the groups can be very
small, they are not suppressed, and an origin can reveal sensitive care.
Only logged-in `staff` / `admin` get them (`GET /api/opd/origins`,
`GET /api/opd/history/origins`), never the public pages, the board, the
central API, shared caches or logs. These views are not audited
([`docs/api.md`](docs/api.md) says why).

## Architecture

```
HOSxP (MySQL, SELECT-only account)
   │  every 5 min, cron: node --env-file=.env.sync scripts/sync-hosxp.mjs
   ▼                      (HIS_* + role bkh_wait_sync, one transaction per run)
PostgreSQL bkh_wait.wait
   his_ward, his_spclty           ward / spclty names, HOSxP bed capacity
   ward_state, ward_spclty_state  current census (last successful sync)
   bed_slot                       physical beds + occupied flag (public)
   bed_occupant                   RESTRICTED: HN per occupied bed; app reads it only via
                                  bed_occupants_for_ward() (audited), sync role write-only
   opd_waiter                     RESTRICTED: HN / queue no. of today's OPD waiters; app reads
                                  it only via opd_waiters_for_clinic() (audited), sync write-only
   occupancy_snapshot             history, one row per ward per sync
   daily_census                   one row per (date, ward), finalized after midnight
   sync_run                       one row per run (job beds | opd, ok / error code)
   his_opd_clinic, opd_route      OPD clinics (kskdepartment) + department -> clinic routes
   opd_state, opd_hourly          OPD waits now / per hour (scripts/sync-opd.mjs, every 5 min)
   opd_daily                      one row per (date, clinic), finalized the next day
   opd_state_origin               RESTRICTED: opd_state split by origin department
   opd_daily_origin               RESTRICTED: the same for finalized days (seen, service steps)
   opd_std_day, opd_std_group     the province's standard query per day / department (db/022)
   opd_std_today_day / _group     the same for today so far, provisional (/opd, db/023)
   opd_bottleneck_day/_stage/_hourly  bottleneck of today: WIP / waits per point (/opd, db/024)
   opd_std_spclty_day / _group    the same visits per spclty (/opd/province, db/025)
   opd_std_today_spclty_*         the same for today so far (db/025)
   lab_day, lab_day_*             lab dashboard: daily aggregates of the days before today
                                  (scripts/sync-lab.mjs, hourly; db/026), lab_label code names
   lab_qc_test, lab_iqc_month,    lab quality keyed in by the lab at /lab/entry (db/027, written
   lab_eqa_program, lab_eqa_round by the web app only, audited), lab_editor = who may enter
   opd_clinic_config              staff overrides of clinic name / visible / order /
                                  merge_into (SQL)
   his_guard                      OPD worker: lease / back-off of HOSxP reads (db/015)
   ward_config, department        staff overrides (PUT /api/departments)
   ward_catalog (view)            HOSxP wards + overrides = the one definition
   │                              of name, capacity, virtual, department
   ▼  role bkh_wait_app (SELECT on the sync tables)
Next.js web app (pm2, 127.0.0.1:3084, nginx :84)
   /            board (asOf = last sync, "stale" warning after 30 min)
   /api/board, /api/trend, /api/refer, /api/departments
   /api/beds/occupants            HN per bed, staff session only, audited
   /opd         OPD board (stale after 15 min during 06:15-20:30)
   /opd/history, /opd/province   finalized OPD days: statistics / province standard query (public)
   /lab         lab dashboard (public, aggregates only, days before today; tab quality = IQC/EQA)
   /lab/entry   IQC / EQA entry (admin or staff listed in lab_editor), /api/lab/quality/*
   /api/opd/board
   /api/opd/waiters               HN of a clinic's OPD waiters, staff session only, audited
   /api/opd/origins, /api/opd/history/origins   by origin department, staff session only
   /api/v1/census, /api/v1/beds/current, /api/v1/opd/current, /api/v1/opd/daily
                                          central API (Bearer key)
```

## Bed definitions (HOSxP, `scripts/lib/hosxp.mjs`)

| | |
|---|---|
| wards | `ward.ward_active = 'Y'`, minus virtual wards (`ward_config.is_virtual`, ward 17 Home Ward) and hidden ones |
| beds (เตียงทั้งหมด) | `ward_config.bed_capacity`, else `bedno ⨝ roomno` per `roomno.ward`, else `ward.bedcount` |
| patients | still admitted — `ipt.dchdate IS NULL`, or `TIMESTAMP(dchdate, dchtime) > NOW()` (a planned discharge entered ahead, e.g. same-day eye surgery: in the bed until that time) — `AND ipt.regdate >= CURDATE() - INTERVAL 180 DAY` (`ipt.ward` = current ward) |
| beds in use (เตียงคนนอน) | distinct `iptadm.bedno` of those patients (bed of their current ward) |
| free (เตียงว่าง) | `max(beds - beds in use, 0)` |
| bed slots | every `bedno ⨝ roomno` of the ward, order `roomno`, `bed_order`, `bedno`; occupied = a current patient of the ward has it in `iptadm.bedno` |
| department | `ward_config.department_code` → `wait.department`; fallback: ward's dominant `ipt.spclty` |
| admitted / discharged (day D) | `ipt.regdate = D` / `ipt.dchdate = D` (board "today": only discharges whose time has passed) |
| patient days (day D) | midnight census: `regdate <= D AND (dchdate IS NULL OR dchdate > D)`, same 180-day cutoff |
| well newborns | left out of **every** row above (patients, beds in use, bed slots, admitted / discharged, patient days, spclty): `ipt.ipt_admit_type_id = 4` ("แรกเกิด"; NULL type → has an `ipt_newborn` row). A sick baby admitted in its own right (type 1) is counted. Same rule as bkh-kpi's ward box (`IS_NEWBORN`) |

Well newborns: standard bed-occupancy rule — a baby born here stays with
its mother and does not take a bed of its own. In HOSxP (FY2569, checked
2026-12-11) every type-4 admission is 0–1 day old with an `ipt_newborn`
row; the baby is registered in ตึกแม่และเด็ก (ward 03) while the mother's
admission stays in ตึกสูติกรรม LR (ward 04). Figures stored before this
rule (`occupancy_snapshot`, finalized `daily_census` days) still include
them; they are not recomputed.

180-day cutoff: a few never-discharged `ipt` rows from 2024-07..2025-01
(ward NULL) are leftovers; the longest real stay in two years was 90 days.

## OPD definitions (HOSxP, `scripts/lib/hosxp-opd.mjs`)

Wait = registration (`ovst.vstdate + vsttime`) → first `ovst_service_time`
row of type `OPD-DOCTOR` at a doctor-exam clinic. Clinics, routes, the
waiting / stale rules and the estimate are defined in the header of
`scripts/lib/hosxp-opd.mjs` and in [`docs/api.md`](docs/api.md) "OPD".
Visits marked as off-site (`ovst.at_hospital = 'N'`) are in no waiting
figure, only in the visit-flow bucket `offsite` and, for staff, per origin.
Rename / hide / order a clinic (until there is a settings page):

```sql
INSERT INTO wait.opd_clinic_config (clinic_code, display_name, visible, sort_order, updated_by)
VALUES ('001', 'ห้องตรวจโรคทั่วไป', true, 10, 'admin')
ON CONFLICT (clinic_code) DO UPDATE SET display_name = EXCLUDED.display_name,
  visible = EXCLUDED.visible, sort_order = EXCLUDED.sort_order, updated_at = now();
```

**Merge a clinic into another** (`merge_into`, db/014): the OPD worker
and the backfill count the clinic's visits as visits of the target clinic
(doctor exam clinic, current department, routes, waiting, hourly, wait
segments, steps, waiter list; active doctors are added up), so the clinic
has no room of its own anywhere (board, history, Excel, `/api/v1/*`, the
staff figures by origin, the waiter list). As an **origin** (`main_dep`)
it stays itself, inside the target room. `visible` is not changed by it.
The value must be another clinic code (1–3 letters / digits, CHECK). The
worker ignores a rule (and logs `MERGE_RULES_IGNORED`) whose target is not
a HOSxP department, is a non-doctor point, or is itself merged. SQL only;
no page or API changes it.

```sql
-- add (or change) a rule
INSERT INTO wait.opd_clinic_config (clinic_code, merge_into, updated_by)
VALUES ('0NN', '001', 'admin')
ON CONFLICT (clinic_code) DO UPDATE SET merge_into = EXCLUDED.merge_into,
  updated_by = EXCLUDED.updated_by, updated_at = now();
-- remove a rule
UPDATE wait.opd_clinic_config SET merge_into = NULL, updated_at = now() WHERE clinic_code = '0NN';
```

A rule changes only what is counted **after** it was set: the next OPD run
(today and the days it finalizes) and later backfills. Days that are
already finalized keep their stored figures. `--resteps=N` (within 92
days) or `backfill-opd.mjs --steps-only` (any range, "Recompute the steps
of stored days") recounts their steps and origins with the rule; their `visits`,
`seen` and wait segments do not change. The web app never shows the
merged clinic's own stored rows and does not add them to the target when it
reads (docs/api.md "Hidden and merged clinics"). The backfill refuses to
start without the rules of db/014.

## Lab definitions (HOSxP, `scripts/lib/hosxp-lab.mjs`, db/026, `/lab`)

Daily aggregates only (no HN / VN / order number in PostgreSQL), one row set
per calendar day, written by `scripts/sync-lab.mjs` (cron hourly at :41:
the last 10 days before today that are missing or were computed before
they were 3 days old, at most 3 per run, guard `lab`) and by
`scripts/backfill-lab.mjs` (history, outside office hours). The header of
`scripts/lib/hosxp-lab.mjs` is the full definition; in short:

| | |
|---|---|
| order (ใบสั่ง) | `lab_head` of `order_date` = day with at least one `lab_order` row (the empty "master" orders are left out) |
| item (รายการตรวจ) | a `lab_order` row of such an order (a profile counts each row) |
| department | ER = `order_department` '011' (ordered from the ER room, OPD or IPD); IPD = `department` 'IPD'; OPD = the rest. `lab_priority_id` is not used (mostly empty) |
| TAT | receive (`receive_date + receive_time`) → report (`report_date + report_time`, `confirm_report` = 'Y'), whole minutes, per order, only the routine in-house forms (`TAT_FORM_IDS`: hematology, microscopy, chemistry, blood bank, immunology, ANC; not external lab, self-reported, microbiology, pathology, special tests). -60..-1 min (clock skew between the lab PCs) count as 0; below -60 or above 24 h are dropped. Stored as minute histograms, so medians / P90 / "% within target" are exact for any range |
| targets | OPD 60 min (hospital target); IPD 60 and ER 30 min are defaults (`LAB_TAT_TARGET_MIN`, src/lib/lab/types.ts) until the lab confirms them |
| test groups | an order is in a group when it has one of the group's `lab_items_code` (`TEST_GROUPS`); ALL = every TAT order |
| heatmap | orders per `HOUR(receive_time)` of the orders received on their order day, averaged per weekday |
| cancelled | `lab_head_abort` by `DATE(abort_datetime)` and `lab_abort_type_id`; % = cancelled ÷ (orders + cancelled) |
| duplicate reasons | `lab_head_reason` rows of the day's orders by type |
| critical / abnormal | `lab_order.critical_result` / `abnormal_result` = 'Y'; % abnormal = abnormal ÷ items with a result |
| income | `opitemrece` income '07' of `rxdate` = day, `sum_price`, inpatient = has an AN, scheme = `pttype.hipdata_code` (groups as bkh-kpi :82) |

Public page: per-test counts of 1-4 (critical / abnormal) and TAT cells with
1-4 measured orders are shown as "<5". `/lab/preview` shows the page with
synthetic data under `next dev` only.

## Lab quality (IQC / EQA, db/027, `/lab?tab=quality`, `/lab/entry`)

HOSxP has no IQC / EQA data: the lab keys in monthly IQC summaries and EQA
rounds at `/lab/entry`; `/lab` shows the tab **คุณภาพ IQC/EQA** to everybody
(aggregates of QC material, no patient data). Formulas: `src/lib/lab/quality.ts`.

| | |
|---|---|
| IQC row | one per test × QC level (1-3) × month: target mean (required) / SD (optional), observed mean / SD (SD > 0), runs (≥ 1), rejected runs (≤ runs), optional Westgard violation counts (1-3s, 2-2s, R-4s, 4-1s, 10x), optional bias %, note |
| CV % | observed SD ÷ observed mean × 100 |
| Bias % | the entered bias %, else (observed mean − target mean) ÷ target mean × 100 |
| per test (period) | CV = mean of the CVs of its rows (levels × months), \|Bias\| = mean of the \|bias\| of its rows (absolute first: +/− levels do not cancel) |
| Sigma | (TEa − \|Bias\|) ÷ CV; ≥ 6 World class, ≥ 4 ดี, ≥ 3 พอใช้, < 3 ต้องปรับปรุง; recommended rules per "Westgard Sigma Rules" (`westgardRule`) |
| TEa | per test (`lab_qc_test.tea_pct`); the seeds are generic CLIA 2024 limits (Na ±4 mmol/L and K ±0.3 mmol/L as % at 140 / 4.0) — **the lab must review them** |
| % IQC accepted | 1 − Σ rejected runs ÷ Σ runs; target ≥ 98% (`IQC_TARGET_PCT`) |
| % EQA acceptable | Σ acceptable analytes ÷ Σ analytes of the rounds; target ≥ 95% (`EQA_TARGET_PCT`) |
| EQA status | per round and per programme: % ≥ programme `target_pct` (95) pass, ≥ `warn_pct` (80) warn, else fail; derived when read, so a changed threshold applies to the history |
| period | IQC: the months overlapping the period; month / fiscal-year modes use the whole calendar month / fiscal year (not cut to the HOSxP days). EQA: by round date. The chart shows the 12 months of the fiscal year |

**Who can enter** (`canEditLabQuality`): every admin; a staff member only
when an admin listed them at `/lab/entry?tab=editors` (table
`lab_editor`: `sso:<sub>` of an approved Provider ID user, or a
`WAIT_USERS` name); partners (access codes) never. Editors may also edit the
test / programme masters (never deleted, only switched off). Re-checked on
every request; the APIs refuse cross-origin writes (same check as `/api/admin`).
Every insert / update / delete appends one `audit_log` row in the same
transaction: `action LIKE 'lab_quality.%'`, `entity` = table,
`detail` = `{ old, new }`.

## HOSxP query safety

HOSxP is the hospital's live database. On 2026-12-01 a dry run of the
history backfill hung: MariaDB chose a plan for the route query that
materialised all OPD-DOCTOR rows of 28 days instead of looking them up per
visit. The client gave up after 30 s, but **the query kept running on the
server** for minutes (the server had no statement time limit), and killing
our script did not stop it. What protects against this now
(`scripts/lib/hosxp.mjs`, `hosxp-opd.mjs`, `plan-check.mjs`):

- **Server-side limit (the only thing that stops a query on the server).**
  Every HOSxP connection first sets `max_statement_time` for its session
  (10 s for the workers and the backfill, at most 20 s), reads it back, and
  refuses to work without it (`HIS_NO_STATEMENT_LIMIT`). The server then
  ends a longer statement itself (`HIS_STATEMENT_TIMEOUT`). Whether this
  also applies to prepared statements (`execute()`, which the workers use)
  is checked on the real server by `sync-opd.mjs --check-his-limit`, which
  `server-upgrade.sh` runs before anything else reads HOSxP.
- Our code never sends `KILL` (the HOSxP account may only read). The
  client timeout (30 s, also during prepare) and closing the socket only
  protect our process: after a timeout, a lost connection or any error that
  is not an ordinary server answer, the connection is destroyed and never
  used again, and `close()` never waits.
- **Query shapes.** No derived tables in the route and visit queries: each
  visit looks up its own rows by `vn` (correlated subqueries), and the
  route query covers 4 days per statement (7 pieces, added up in memory;
  any error discards all of them). Results are the same as before.
- **Plan check.** EXPLAIN (it reads no data) is checked against an
  allow-list before the route pieces run (worker and backfill) and before
  each day of the backfill: unknown shapes, DERIVED / MATERIALIZED tables,
  full scans, lookups not by `vn` or too many estimated rows are refused
  (`HIS_PLAN_*`).
- **No retry storms (OPD worker, db/015 `his_guard`).** A run reads HOSxP
  only after it took a lease (15 min); a killed run blocks others only until
  its lease ends. After a heavy failure (timeout, killed query, lost
  connection, budget used up) the next runs are skipped for 15, 30, then
  60 min (`opd sync skipped: HOSxP back-off ...`, exit 0). A failed route
  refresh is not repeated before 60 / 120 / 240 / 360 min; meanwhile the
  stored routes are used for up to 7 days (`opd sync WARNING: ...`) and,
  after a timeout, only today's board is read in that run. HOSxP time per
  run: 60 s (cron) or 10 min (`--backfill`, `--resegment`, `--resteps`).
  To let the worker try again at once after a fix:
  `sudo -u postgres psql -d bkh_wait -c "UPDATE wait.his_guard SET not_before = now(), failures = 0"`.
- **Backfill:** preflight, circuit breakers and `--max-days` ("OPD history
  backfill" below).
- The bed worker (`sync-hosxp.mjs`, small queries) has the same 10 s
  limit and 60 s per run, and stops at its first failure; it has no
  back-off. `fetchDominantSpclty` (every 6 h) reads 365 days of `ipt`:
  check its EXPLAIN after an upgrade of HOSxP.

### Emergency: one of our queries is still running on HOSxP

For the HOSxP administrator. **Never restart the database server for this.**

1. Stop our side first, so nothing starts the query again: comment out the
   two cron lines (`crontab -e`), stop a running backfill (Ctrl-C), and
   block the OPD worker:
   `sudo -u postgres psql -d bkh_wait -c "UPDATE wait.his_guard SET not_before = now() + interval '1 day'"`.
2. Find the query (read only):

```sql
SELECT id, user, host, db, command, time, state, LEFT(info, 80) AS info
  FROM information_schema.PROCESSLIST
 WHERE user = '<the HIS_USER of /var/www/wait/.env.sync>' AND command <> 'Sleep'
 ORDER BY time DESC;
```

3. Before stopping it, check **all** of these: `user` is our account (it
   is used by nothing else), `command` is `Execute` or `Query`, `info`
   starts with `SELECT` (or `EXPLAIN`) and reads `ovst` /
   `ovst_service_time` / `ipt`, and `time` is far above 10 s (our limit).
   Then stop **only that statement**: `KILL QUERY <id>;` (the connection
   stays; the worker treats it as a heavy failure and backs off). If the
   list shows something else, do not kill it: ask the HOSxP vendor.
4. Afterwards: undo step 1 (cron lines; `UPDATE wait.his_guard SET
   not_before = now(), failures = 0`), and send us the time, `info` and the
   EXPLAIN of that query.

## Development

```bash
cp .env.example .env            # WAIT_* (PostgreSQL), session secret, users
cp .env.sync.example .env.sync  # HIS_* + WAIT_SYNC_DATABASE_URL (sync worker)
npm ci
npm run dev                     # http://localhost:3001
npm run sync:dry                # read HOSxP, print what would be written (no PostgreSQL)
npm run sync:opd:dry            # same for the OPD worker (add -- --date=YYYY-MM-DD for a past day;
                                #   reads the merge rules of db/014 from PostgreSQL, writes nothing)
npx tsc --noEmit && npm run lint
```

Without PostgreSQL the board answers 503 (`WAIT_DB_NOT_CONFIGURED`); it
shows data only after one successful sync (`SYNC_NOT_READY` before).

SQL research against HOSxP only through `node .claude/skills/db-cli/scripts/query.mjs`.

Backup account for `WAIT_USERS` (role `admin`, `staff` or `partner`):

```bash
node scripts/hash-password.mjs alice admin      # prompts for the password
```

Central API key for `WAIT_API_KEYS` (prints the key once + the hash entry):

```bash
node scripts/make-api-key.mjs moph-region3
```

## Sign-in and user management (same as bkh-kpi :82)

`/login` offers, in this order:

1. **เข้าสู่ระบบด้วย Provider ID** — PLK Health ID / MOPH Provider ID
   (OIDC via Auth.js). Shown only when `AUTH_PLKHEALTH_ISSUER`, `_ID`,
   `_SECRET` and `_REDIRECT_URI` (path `/auth/callback`) are set.
   `AUTH_PLKHEALTH_ALLOWED_ORGS` must list the allowed hospcodes — empty
   denies every SSO sign-in. A first sign-in creates a **pending** row in
   `wait.app_user`; an admin approves / rejects it or grants admin at
   `/admin/users`. `AUTH_ADMIN_SUBS` subs are always approved admins.
2. **รหัสสำหรับบุคคลภายนอก** — per-person code issued by an admin at
   `/admin/access-codes` (name, organisation, expiry default 7 days, max
   90). The code is shown once; only an HMAC (`WAIT_ACCESS_CODE_SECRET`) is
   stored in `wait.access_code`. Revoking keeps the record. A code session
   is role `partner`: boards + own refer-back requests, never HN.
3. **บัญชีสำรอง** (collapsed) — `WAIT_USERS` username / password, for when
   SSO is not available. Keep one `admin` entry here until Provider ID works
   on :84, so someone can approve users and issue codes.

Every request re-reads the user / code store, so approvals, role changes
and revocations apply immediately; sessions last at most 8 h. HN views
(`/api/beds/occupants`, `/api/opd/waiters`, staff / admin only) are audited with an actor that
names the person (`sso:<sub>:<name>`, `local:<user>`). Logins and admin
actions are in `wait.audit_log` (`action LIKE 'auth.%'`, `user.update`,
`access_code.%`).

**Before Provider ID works on :84** the IdP must accept the redirect URI
`https://10.10.10.159:84/auth/callback` for the client in
`AUTH_PLKHEALTH_ID` (ask the PLK Health ID / Provider ID administrators to
register it, or issue a separate client and put its id / secret in
`/var/www/wait/.env`). Until then the button fails at the IdP; use the
backup account or access codes. Cookies are app specific
(`bkh-wait.*`), so being signed in to bkh-kpi on :82 does not interfere.

## Production (server 10.10.10.159, mirrors bkh-kpi on :82)

Path `/var/www/wait`, deploy only `main`. pm2 process `bkh-wait` on
`127.0.0.1:3084`, nginx listens on **:84** (https) and proxies to it.

- New server: `scripts/server-first-deploy.sh` (see its header).
- Existing install from before the sync worker (HIS_* in `.env`, cron
  `snapshot.mjs`): `bash scripts/server-upgrade-sync.sh` once — moves HIS_*
  to `.env.sync`, creates role `bkh_wait_sync`, checks HOSxP (dry run),
  runs migration 003, the first sync, rebuilds, swaps the cron line,
  restarts, then migration 004 (snapshots read-only for the app). A failure
  before the switch leaves the old app and its cron working; fix and
  re-run. Existing history is kept.

Every later deploy (including the OPD board and the bed-HN upgrade):

```bash
cd /var/www/wait && git fetch origin main && git reset --hard origin/main
bash scripts/server-upgrade.sh
```

`scripts/server-upgrade.sh` (as bkhadmin, no sudo, safe to re-run): git
reset to origin/main, auth settings in `.env` (copies `AUTH_PLKHEALTH_ISSUER`
/ `_ID` / `_SECRET` / `_ALLOWED_ORGS` and `AUTH_ADMIN_SUBS` from
`/var/www/kpi/.env` when missing, sets `AUTH_PLKHEALTH_REDIRECT_URI` to
`https://10.10.10.159:84/auth/callback` when missing, generates
`AUTH_SECRET` / `WAIT_ACCESS_CODE_SECRET` when missing; never prints
values), npm ci, preflight dry run of both workers, pending
migrations (005 OPD, 006 bed slots / occupants, 007 sign-in, ...), one bed sync,
build, pm2 restart, first OPD sync with 30 days backfill when OPD is new,
adds the bed / OPD cron lines if missing, then checks `/api/board` has
`bedSlots` and `/api/beds/occupants` / `/api/opd/waiters` answer 401 without login.
`scripts/server-upgrade-opd.sh` is now a wrapper around it.

Upgrade notes for 007 (sign-in like bkh-kpi):
- Additive: tables `app_user`, `access_code` (app role: no DELETE).
- Everybody signs in again once (new Auth.js cookie; the old
  `bkh_wait_session` cookie is ignored). Existing `WAIT_USERS` keep
  working as the backup login; refer requests they created stay "mine".
- After the upgrade: sign in with a `WAIT_USERS` admin (or an
  `AUTH_ADMIN_SUBS` Provider ID account once the :84 redirect URI is
  registered) and approve staff at `/admin/users`.

Upgrade notes for 026 (lab dashboard `/lab`):
- Additive: tables `lab_day`, `lab_day_volume`, `lab_day_tat`, `lab_day_item`, `lab_day_abort`,
  `lab_day_reason`, `lab_day_income`, `lab_label` (app SELECT; sync SELECT / INSERT / DELETE, names
  also UPDATE) and the guard job `lab` in `his_guard`. Nothing else changes.
- HOSxP: five statements per day (`lab_head` by its order-date index with `lab_order` /
  `lab_head_reason` looked up by the order number, `opitemrece` by its rxdate index with `pttype`,
  the small `lab_head_abort` scanned) and one small read of code names per run. Every plan is
  checked before it runs (`plan-check.mjs` `LAB_*_PLAN`); EXPLAIN checked 2026-12-28, a day reads
  well under 0.1 s. New worker `scripts/sync-lab.mjs` (own guard and lock, never touches the bed /
  OPD figures); `server-upgrade.sh` runs its dry run in the preflight and adds the cron line
  (`41 * * * *`, log `logs/sync-lab.log`). No new env: `.env.sync` as the other workers.
- Deploy: `npm run -s db:migrate -- --to 026`, build and restart, then the history (outside office
  hours, dry run first; 31 days per run without `--max-days`):

```bash
cd /var/www/wait
node --env-file=.env.sync scripts/backfill-lab.mjs --from=2025-10-01 --to=2025-10-31 --dry-run
node --env-file=.env.sync scripts/backfill-lab.mjs --from=2025-10-01 --to=2025-10-31
# month by month up to yesterday; --redo recomputes days that exist (after a definition changed)
```

- Check: `SELECT min(day), max(day), count(*) FROM wait.lab_day`.
- Rollback: remove the cron line; an older build ignores the tables.

Upgrade notes for 027 (lab quality IQC / EQA, `/lab?tab=quality`, `/lab/entry`):
- Additive: tables `lab_qc_test`, `lab_eqa_program` (app SELECT / INSERT / UPDATE, no DELETE),
  `lab_iqc_month`, `lab_eqa_round`, `lab_editor` (app SELECT / INSERT / UPDATE / DELETE); the sync role
  gets nothing. Seeds: 10 generic tests with public CLIA TEa and 7 generic EQA programmes (edit at
  `/lab/entry?tab=master`). No HOSxP access, no new env, no cron.
- Deploy: `npm run -s db:migrate -- --to 027`, build and restart.
- Then an admin opens `/lab/entry?tab=editors` and grants the lab staff (they must have signed in
  once with Provider ID and been approved at `/admin/users`, or have a `WAIT_USERS` entry).
- Check: `SELECT count(*) FROM wait.lab_qc_test` (10 after the migration);
  `SELECT at, actor, action FROM wait.audit_log WHERE action LIKE 'lab_quality.%' ORDER BY id DESC LIMIT 20`.
- Rollback: an older build ignores the tables.

Upgrade notes for 025 (แบบจังหวัด tab by spclty, as the provincial dashboard):
- Additive: tables `opd_std_spclty_day`, `opd_std_spclty_group`, `opd_std_spclty`,
  `opd_std_today_spclty_day`, `opd_std_today_spclty_group` (app SELECT, sync SELECT /
  INSERT / DELETE, names also UPDATE). Needs 022 and 023. The day rows reference
  `opd_std_day` / `opd_std_today_day` (ON DELETE CASCADE): written in the same transaction.
- HOSxP: the standard query now also selects `ovst.spclty`, `ovst.an` (admitted), one more
  lookup in `prscrpt_delivery` by its unique vn (eq_ref, `STD_PLAN` "pd") and the special
  investigation (opitemrece income '09') from the existing opitemrece lookup; the spclty
  names come in the same small read as the department names. No extra query per run.
  EXPLAIN checked 2026-12-21; a weekday read stays well under 0.1 s.
- `/opd/province` shows only the province's txt query by spclty (no `?by` / `?def`): every
  visit, extra test = LAB / X-RAY, five lines per spclty, no chart. docs/opd-history.md "แท็บแบบจังหวัด".
- Deploy: `npm run -s db:migrate -- --to 025`, then build and restart the app and the OPD
  worker. Days computed before 025 count as missing: the worker recomputes the last 7 days
  by itself (2 per run); older days with the backfill (outside office hours, dry run first;
  without --redo it reads only the days that have no spclty figures yet):

```bash
cd /var/www/wait
node --env-file=.env.sync scripts/backfill-opd.mjs --province-std-only --from=2025-10-01 --to=2025-10-31 --dry-run
node --env-file=.env.sync scripts/backfill-opd.mjs --province-std-only --from=2025-10-01 --to=2025-10-31
# month by month up to yesterday
```

- Check: `SELECT count(*) FROM wait.opd_std_day d WHERE NOT EXISTS (SELECT 1 FROM wait.opd_std_spclty_day s WHERE s.visit_date = d.visit_date)` (0 = all filled)
- Rollback: an older build ignores the new tables (its STD_SQL works as before).
- Tests: `npm test` (node:test, PGlite with every migration; synthetic data only).

Upgrade notes for 024 (bottleneck of today on `/opd`, "คอขวดและเวลารอแต่ละจุด (วันนี้)"):
- Additive: tables `opd_bottleneck_day`, `opd_bottleneck_stage`, `opd_bottleneck_hourly` (app
  SELECT, sync SELECT / INSERT / DELETE). Needs 023 first (it uses today's standard rows).
- **No extra HOSxP query.** Every worker run joins, in memory by vn, today's visits of the
  board with today's rows of the standard query it already reads (db/023; the standard query
  now also selects `o.vn` as the join key, EXPLAIN unchanged, checked 2026-12-17) and writes
  WIP, ages, in / out of the last hour and per hour, and completed waits per point, for the
  hospital and per main_dep (`scripts/lib/opd-bottleneck.mjs`, docs/opd-history.md "คอขวดวันนี้").
  Written in a SAVEPOINT: a failure logs `today's bottleneck not written`, the board is
  written either way. When the standard read fails or backs off, nothing is written.
- Deploy: `npm run -s db:migrate -- --to 024`, then build and restart as usual. No backfill.
  The live dry run prints the hospital totals (`"bottleneck"`).
- The per-point targets (screen 60, doctor 60, exam 30, after-doctor 60, lab 60, drug 30
  min) are defaults of `STAGE_TARGET_MIN`, not hospital rules; the total keeps 120 min.
- `/opd/preview` shows the page with synthetic data under `next dev` only (404 in production).
- Check after a run: `SELECT visit_date, now_at, visits, joined, computed_at FROM wait.opd_bottleneck_day`
- Rollback: an older build ignores the three tables.

Upgrade notes for 023 (today's averages on `/opd`, "ค่าเฉลี่ยวันนี้ (คนที่จบแล้ว)"):
- Additive: tables `opd_std_today_day`, `opd_std_today_group` (app SELECT,
  sync SELECT / INSERT / DELETE). Needs 022 first. Nothing else changes; the
  live queue figures of `/opd` stay as they are.
- Deploy: `npm run -s db:migrate -- --to 023`, then build and restart the
  app and the OPD worker as usual. No backfill: the next worker run (every
  5 min) writes today; before that the section says there is no data yet.
- Every worker run now also reads the standard query of today (one day,
  about 0.1 s on HOSxP, same EXPLAIN check `STD_PLAN` and guard `opd_std`
  as the 022 catch-up). Drug and total count only closed visits (ovstost
  '99'); screen and doctor as soon as their times exist (docs/opd-history.md
  "ค่าเฉลี่ยวันนี้"). A failed read only logs `opd sync WARNING: standard
  query ...` and backs the guard off; a failed write logs
  `today's standard figures not written`; the board is written either way.
- The tables hold today only (an earlier day is replaced); the แบบจังหวัด tab
  and `/opd/history` never read them (closed days only, from 022).
- Check after a run: `SELECT visit_date, included, closed, computed_at FROM wait.opd_std_today_day`
- Rollback: an older build ignores the two tables.

Upgrade notes for 022 (แบบจังหวัด tab = the province's standard query):
- Additive: tables `opd_std_day`, `opd_std_group`, `opd_std_department`
  (app SELECT, sync SELECT / INSERT / DELETE, names also UPDATE) and the
  guard job `opd_std` in `his_guard`. Nothing is dropped; db/019
  `opd_daily_group` is still written but no longer shown.
- The tab now shows, per department (`ovst.main_dep`), the COUNT / AVG of
  the province's "Query มาตรฐาน" (docs/opd-history.md "แท็บแบบจังหวัด":
  definitions, differences to the old figures, suppression). HOSxP query:
  `scripts/lib/hosxp-opd-std.mjs` (one row per visit, lookups by `vn`, plan
  check `STD_PLAN`; about 60-100 ms a day on HOSxP, 2026-12).
- The OPD worker computes the days before today that have no figures yet
  (at most the last 7 days, 2 per run, read last in the run; a failure only
  logs `opd sync WARNING: standard query ...` and pauses those reads 60-360
  min via guard `opd_std`). Right after the deploy it fills the last 7 days
  by itself within about 20 minutes.
- Older days: by hand, outside office hours, with the hospital's approval
  for the range (as "OPD history backfill"). Dry run first:

```bash
cd /var/www/wait
node --env-file=.env.sync scripts/backfill-opd.mjs --province-std-only --from=2025-10-01 --to=2025-10-31 --dry-run
node --env-file=.env.sync scripts/backfill-opd.mjs --province-std-only --from=2025-10-01 --to=2025-10-31
# month by month (at most 31 days per run without --max-days); --redo replaces computed days
```

- Check (no rows = every day of the range is computed):
  `SELECT d::date FROM generate_series('2025-10-01'::date, current_date - 1, '1 day') d WHERE NOT EXISTS (SELECT 1 FROM wait.opd_std_day s WHERE s.visit_date = d::date)`
- Rollback: the old tab code reads only db/019, so an older build works
  with 022 applied.
- Deploy: apply the migration with `npm run -s db:migrate -- --to 022`,
  then build and restart the app and the OPD worker as usual.
- `/opd/history` (no new migration, reads 022 too): its main part is now
  the same four standard measures per department as the แบบจังหวัด tab,
  with the same suppression; days without `opd_std_day` are counted as
  missing ("มีข้อมูล X จาก Y วัน"), never filled from the old figures. The
  old 5/6-step summary and the origins popup are gone from the page; lab
  turnaround (020) stays; old charts are in a folded supplementary part.
  Older days need the same `--province-std-only` backfill as above.

Notes for the แบบจังหวัด tab (`/opd/province`, no migration; replaced by 022):
- A third tab next to "วันนี้ (เรียลไทม์)" and "สถิติย้อนหลัง": our own waits
  in the layout of the provincial dashboard
  (https://datacenter.plkhealth.go.th/opd-wait/), by month (at most 15) and
  by day, ทั้งวัน / เช้า / บ่าย, five groups per row, target 120 minutes.
  Public like `/opd/history`, state in the URL (`?shift=am|pm`,
  `?month=YYYY-MM`). Definitions, validity and suppression:
  docs/opd-history.md "แท็บแบบจังหวัด".
- Reads only `wait.opd_daily_group` (db/019) and `opd_daily` / `opd_clinic_config`
  from PostgreSQL; no HOSxP read, no worker change. Days count only when
  their groups are valid (`groups_at = steps_at`): they are on production
  after the 021 step-4 recompute. Check (no rows = every finalized day has
  valid groups):
  `SELECT visit_date FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND groups_at IS DISTINCT FROM steps_at GROUP BY 1 ORDER BY 1`
- One computation per data version (every month and day of the window),
  cached 10 min, sharing the 2 compute slots of `/opd/history`.
- Suppression (own rule, not the /opd/history one): each row (day, month,
  the window) and each period (ทั้งวัน / เช้า / บ่าย) is decided on its own
  over รวม = the 4 groups. Cells with n 1-4 are hidden; when exactly one
  group is hidden under a shown รวม, the smallest other non-empty group is
  hidden too. There is no link ทั้งวัน = เช้า + บ่าย, month = its days or
  window = its months, so a small group never hides a large cell of another
  row or period. Accepted risk: a hidden cell can be estimated by
  subtracting across periods or rows (mean waits only, no identities; the
  provincial site shows even single-visit cells). See docs/opd-history.md.
- Also in this version: the /opd visit card counts in "คน" (same numbers),
  and the "90% รอไม่เกิน" (P90) figure is no longer shown on /opd, /opd/history or in the Excel file
  (the APIs still return it).

Notes for the per-view suppression of `/opd/history` (no migration):
- Every table or chart of the page is suppressed on its own list(s) only
  (docs/opd-history.md "การปิดค่ากลุ่มเล็ก"): cells with n 1-4 are hidden,
  then the smallest other non-empty cell of the SAME list is hidden with a
  small one. Dropped: ทั้งวัน = เช้า + บ่าย and ทั้งหมด = the 4 groups
  between the steps filters, the link of the filters with the default
  table, ทั้งวัน = เช้า + บ่าย of "เวลาแลป", weekday = its days of a daily
  trend, and a clinic hidden in the clinic table hiding its own trend,
  weekdays and hours. Before, a tiny บ่าย + นัด cell hid the large
  เช้า + นัด cells (e.g. "ปกปิด จาก 318 ราย").
- The steps filters and "เวลาแลป" use the rule of the แบบจังหวัด tab (one
  cell hidden under a total that is not small: one partner). The clinic
  table, the charts and the default steps table (ทั้งวัน + ทั้งหมด) keep the
  older rule within their list (hidden cells: at least 2 and 5 visits).
- The default steps table is decided exactly as before the filters. Main
  sometimes hid more there ("รวม (ไม่มีแลป)" of some clinics) through the
  link with the filters; those cells are shown again.
- Accepted risk: a hidden cell can be estimated by subtracting across views
  (ทั้งวัน - เช้า, ทั้งหมด - the other groups, the default table - a filter,
  a clinic's trend summed against the clinic table, the three periods of
  the Excel sheet "เวลาแลป"). Mean waits only, no identities; the
  provincial site shows even single-visit cells.

Upgrade notes for the bed refresh alignment (no migration):
- The bed worker leaves well newborns out of every bed figure ("Bed
  definitions"). After the first run the board, `/api/board`, `/api/v1/*`
  and today's `daily_census` drop them; stored history is not recomputed.
- The bed worker now runs every 5 min (bkh-kpi :82 refreshes its ward box
  on the same 5-min clock slots). `occupancy_snapshot` still gets one row
  per ward every 15 min. `server-upgrade.sh` only ADDS a missing cron line,
  so change the existing one by hand once:

```bash
crontab -l | grep -F scripts/sync-hosxp.mjs      # shows */15 * * * * ...
crontab -l | sed 's|^\*/15 \(.*scripts/sync-hosxp\.mjs\)|*/5 \1|' | crontab -
crontab -l | grep -F scripts/sync-hosxp.mjs      # now */5 * * * * ...
tail -n 3 /var/www/wait/logs/sync.log            # "sync ok" every 5 min
```

Upgrade notes for 021 (filters of the service steps, `/opd/history`):
- The page loses the "แบบจังหวัด" card and its Excel sheet (it repeated
  "แยกตามแผนก"). Instead "ภาพรวมทุกแผนก", "แยกตามแผนก" and the Excel sheet
  "สรุป 6 ขั้นตอน" get two filters, kept in the URL: `?shift=am|pm`
  (ทั้งวัน / เช้า / บ่าย) and `?group=appt|apptLx|walkIn|walkInLx` (ทั้งหมด /
  นัด / นัด + มี LAB/X-RAY/ตรวจพิเศษ / มาเอง / มาเอง + มี LAB/X-RAY/ตรวจพิเศษ).
  ทั้งวัน + ทั้งหมด (no parameter) is the figure of `opd_daily` as before.
- 021 creates `wait.opd_daily_clinic_group` (aggregates only, at most 32
  rows per clinic and day: the groups of db/019 split by the clinic of the
  steps; `seen`, `steps_n` and the five sums of seconds; CHECKs like db/019;
  FK to the clinic's `opd_daily` row, `ON DELETE CASCADE`) and adds the
  nullable column `opd_daily.clinic_groups_at`. A day's groups are valid
  only when every row of the day has `clinic_groups_at = steps_at` and the
  group rows have `computed_at` equal to it (same pattern as `groups_at`,
  019). No no-lab sums are stored: "รวม (ไม่มีแลป)" under a filter comes
  from the groups with `lab = false`. Grants: `bkh_wait_app` SELECT; the
  sync role SELECT, INSERT, DELETE (no UPDATE). Nothing is computed by the
  migration.
- The old worker, backfill and web app work with 021: they never write the
  new rows (a day that they finalize or recount has no valid per-clinic
  groups afterwards). The new worker, backfill and web app need 021 (without
  it: `PG_42703` / `PG_42P01`, nothing written / 500; the backfill refuses
  with "migration 021 (per-clinic groups) is not applied"), so **migrate
  first**.
- No HOSxP change: the groups come from the visits the worker already reads
  (no new lookup, the plan check is unchanged).
- `wait.opd_daily_group` (019, hospital-wide) is no longer read by
  `/opd/history`, but the "แบบจังหวัด" tab (`/opd/province`, see "Notes for
  the แบบจังหวัด tab") reads it again. The worker still writes it: do NOT drop
  it or `groups_at`.
- Deploy after 21:00 or on a day off:

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/021_opd_daily_clinic_group.sql
npm run db:migrate                # must print "applying 021_opd_daily_clinic_group.sql ... ok"
# 2. new code
bash scripts/server-upgrade.sh
# 3. HOSxP only, no writes: the per-clinic groups add up to every clinic's steps and to the hospital groups
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run --date=2026-12-04 | grep -A3 '"clinicGroups"'   # "check": "OK"
# 4. the stored days, month by month after 21:00 ("Recompute the steps of stored days")
umask 077 && set -o pipefail
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 --dry-run 2>&1 | tee -a logs/backfill-opd.log
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 2>&1 | tee -a logs/backfill-opd.log
# ... every month up to yesterday, then check (no rows = every finalized day has valid per-clinic groups):
sudo -u postgres psql -d bkh_wait -c "SELECT visit_date, count(*) FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND clinic_groups_at IS DISTINCT FROM steps_at GROUP BY 1 ORDER BY 1"
# and per clinic-day the groups add up to the steps and the no-lab total (no rows = OK):
sudo -u postgres psql -d bkh_wait -c "SELECT d.visit_date, d.clinic_code FROM wait.opd_daily d LEFT JOIN wait.opd_daily_clinic_group g ON g.visit_date = d.visit_date AND g.clinic_code = d.clinic_code WHERE d.clinic_groups_at = d.steps_at GROUP BY d.visit_date, d.clinic_code, d.steps_n, d.steps_nolab_n HAVING coalesce(sum(g.steps_n), 0) <> d.steps_n OR coalesce(sum(g.steps_n) FILTER (WHERE NOT g.lab), 0) <> d.steps_nolab_n ORDER BY 1, 2"
```

- Until a day is recomputed, every filter except ทั้งวัน + ทั้งหมด leaves it
  out and says on how many days it was computed. Days finalized by the new
  worker from step 2 on have it at once; today (not finalized) never has it.
- Step 4 reads every stored day once (none has valid per-clinic groups
  yet): about 14 months, so it needs the hospital's approval for each run
  like the backfill. It recounts the steps, the no-lab total, the origins,
  the hospital groups, the lab turnaround and the per-clinic groups of
  these days from what HOSxP holds now, exactly like `--resteps` (run the
  checks of "Upgrade notes for 012", "017", "019" and "020" afterwards).
  Without `--redo` it reads only the days whose figures are not all valid.
- Suppression: each filter is decided on its own (see "Notes for the
  per-view suppression of /opd/history" above; this replaced the first
  rule, where all 15 filters and the default table were decided together).
- Rollback: the previous code, **keeping 021** (the old `db:migrate` only
  warns that it has no file). The page shows "แบบจังหวัด" again (019 is
  still written by both). Days that the old code finalizes or recounts
  meanwhile lose their valid per-clinic groups; after returning, run step 4
  for those dates (without `--redo` it reads only the days that need it).

Upgrade notes for 020 (lab and X-ray turnaround: `/opd` "รอผลแลป" split, `/opd/history` "เวลาแลป"):
- 020 is additive. It adds nullable columns to `opd_state`
  (`lab_not_received`, `lab_in_lab`, `lab_since_sum`, `lab_since_n`,
  `lab_longest_minutes`; CHECKs: all NULL or all consistent with
  `lab_waiting`) and `opd_waiter.lab_received_at` (RESTRICTED like the rest
  of the row), creates `wait.opd_waiters_for_clinic` again with one more
  output column (`lab_received_at`; same audit row, `EXECUTE` for
  `bkh_wait_app` only), creates `wait.opd_daily_lab` (aggregates only, at
  most 4 rows a day: morning/afternoon x appointment; per segment n, the sum
  in seconds, over 60 / 120 min and dropped) and adds the nullable column
  `opd_daily.lab_tat_at`. A day's lab turnaround is valid only when every
  row of the day has `lab_tat_at = steps_at` and the rows of
  `opd_daily_lab` have `computed_at` equal to it (same pattern as
  `groups_at`, 019). Grants: `bkh_wait_app` SELECT; the sync role SELECT,
  INSERT, DELETE (no UPDATE). Nothing is computed by the migration.
- The old worker, backfill and web app work with 020: they leave the new
  columns NULL (the new page shows "-"), never write `opd_daily_lab`, and a
  day they finalize or recount has no valid lab turnaround afterwards. The
  new worker, backfill and web app need 020 (without it: `PG_42703` /
  `PG_42P01`, nothing written / 500; the backfill refuses with "migration
  020 (lab turnaround) is not applied"), so **migrate first**.
- **Rule change of "รอผลแลป"** (header "Lab pending" of
  `scripts/lib/hosxp-opd.mjs`): only in-house lab orders count. Orders of
  the forms "08 - EXTERNAL LAB" and "LAB รายงานผลเอง" (`lab_form_id` 3 and
  22, `LAB_EXCLUDED_FORM_IDS`) no longer mark a visit as waiting for a lab
  result, so `labWaiting` on `/opd`, `/api/opd/board` and
  `/api/v1/opd/current` can be lower than before for the same visits. The
  waiter list's `labPending` follows the same rule.
- The visit query adds **no lookup**: `lab_head lp` and `xray_report xr`
  return one state string each instead of a flag (EXPLAIN through the
  read-only replica on 2025-10-15, 2026-12-04 and 2026-12-08: unchanged,
  `DEPENDENT SUBQUERY`, `ref` on `o.vn`, 1 row each; one day of visits took
  about 0.2 s). The plan check list is unchanged.
- Deploy after 21:00 or on a day off:

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/020_opd_lab_tat.sql
npm run db:migrate                # must print "applying 020_opd_lab_tat.sql ... ok"
# 2. new code (step 3/10 checks the visit plan before anything else reads HOSxP)
bash scripts/server-upgrade.sh
# 3. HOSxP only, no writes: live split per clinic, and the turnaround of a closed day
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run | grep -E '"(allMatch|labWaiting|labNotReceived|labInLab|labLongestSinceOrder)"'
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run --date=2026-12-04 | grep -A60 '"labTurnaround"'
# 4. the stored days, month by month after 21:00 ("Recompute the steps of stored days")
umask 077 && set -o pipefail
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 --dry-run 2>&1 | tee -a logs/backfill-opd.log
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 2>&1 | tee -a logs/backfill-opd.log
# ... every month up to yesterday, then check (no rows = every finalized day has a valid lab turnaround):
sudo -u postgres psql -d bkh_wait -c "SELECT visit_date, count(*) FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND lab_tat_at IS DISTINCT FROM steps_at GROUP BY 1 ORDER BY 1"
```

- Until a day is recomputed, the page leaves it out of "เวลาแลป" only and
  says on how many days it was computed ("ยังไม่คำนวณ" when none). Days
  finalized by the new worker from step 2 on have it at once; today (not
  finalized) never has it.
- Step 4 recounts the steps, the no-lab total, the groups and the origins
  of these days from what HOSxP holds now, exactly like `--resteps` (run
  the checks of "Upgrade notes for 012", "017" and "019" afterwards).
  Without `--redo` it reads only the days whose no-lab figure, groups or
  lab turnaround are not valid. Each run needs the hospital's approval like
  the backfill.
- Rollback: the previous code, **keeping 020** (the old `db:migrate` only
  warns that it has no file). The board shows "-" for the split until the
  new code is back, and "รอผลแลป" counts external orders again. Days that
  the old code finalizes or recounts meanwhile lose their valid lab
  turnaround; after returning, run step 4 for those dates (without
  `--redo` it reads only the days that need it).

Upgrade notes for 019 ("แบบจังหวัด", `/opd/history`):
- 019 creates `wait.opd_daily_group` (aggregates only, at most 32 rows a
  day: day x morning/afternoon x appointment x lab x X-ray x special exam;
  visits seen, visits with all six times and the sums in seconds of the five
  steps; CHECKs like db/011) and adds the nullable column
  `opd_daily.groups_at`. A day's groups are valid only when every row of
  the day has `groups_at = steps_at` and the groups' `computed_at` equals
  it (written in the same transaction as the steps). Grants: `bkh_wait_app`
  SELECT; the sync role SELECT, INSERT, DELETE (no UPDATE). Nothing is
  computed by the migration. The old worker, backfill and web app work with
  019 and never write the groups (a day that they finalize or recount has no
  valid groups afterwards). The new worker, backfill and web app need 019
  (without it: `PG_42703` / `PG_42P01`, nothing written / 500; the
  backfill refuses with "migration 019 (provincial groups) is not
  applied"), so **migrate first**.
- The visit query of the worker and the backfill gets `ovst.ovstist` and
  two more lookups per visit by `vn`: `xray_report xr` (X-ray not
  cancelled, `xray_status_id <> 4`) and `opitemrece sp` (income `09`).
  EXPLAIN through the read-only replica, 2026-12-04 and 2026-12-08: `DEPENDENT
  SUBQUERY`, `ref` on `o.vn` (xr 1 row, sp 2 rows); one day of visits
  took about 144 ms against about 115 ms before. The plan check now requires
  exactly these lookups: step 3/10 of `server-upgrade.sh`
  (`--check-his-limit`) stops with exit 3 if the server plans them
  otherwise; then roll back and send the EXPLAIN of `VISITS_SQL` to the
  developers.
- Rule change: "has lab" (`lb`, db/017 "รวม (ไม่มีแลป)") now needs a
  `lab_head` row with `item_count > 0` (the rule of db/018); empty master
  orders no longer count. On 2026-12-01..04 the counts did not change.
  Stored days keep their figure until they are recounted (step 4).
- Deploy after 21:00 or on a day off:

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/019_opd_daily_group.sql
npm run db:migrate                # must print "applying 019_opd_daily_group.sql ... ok"
# 2. new code (step 3/10 checks the new visit plan before anything else reads HOSxP)
bash scripts/server-upgrade.sh
# 3. HOSxP only, no writes: totals.provincialGroups has appt, apptLx, walkIn, walkInLx and all
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run --date=2026-12-04 | grep -A40 '"provincialGroups"'
# 4. the stored days, month by month after 21:00 ("Recompute the steps of stored days")
umask 077 && set -o pipefail
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 --dry-run 2>&1 | tee -a logs/backfill-opd.log
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 2>&1 | tee -a logs/backfill-opd.log
# ... every month up to yesterday, then check (no rows = every finalized day has valid groups):
sudo -u postgres psql -d bkh_wait -c "SELECT visit_date, count(*) FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND groups_at IS DISTINCT FROM steps_at GROUP BY 1 ORDER BY 1"
```

- Until a day is recomputed, the page leaves it out of "แบบจังหวัด" only
  and says on how many days it was computed ("ยังไม่คำนวณ" when none).
  Days finalized by the new worker from step 2 on have it at once; today
  (not finalized) never has groups.
- Step 4 recounts the steps, the no-lab total and the origins of these days
  from what HOSxP holds now, exactly like `--resteps` (their figures can
  change a little: run both SQL checks of "Upgrade notes for 012" and the
  check of "Upgrade notes for 017" afterwards). Without `--redo` it reads
  only the days whose no-lab figure or groups are not valid. Each run needs
  the hospital's approval like the backfill.
- Rollback: the previous code, **keeping 019** (the old `db:migrate` only
  warns that it has no file). Days that the old code finalizes or recounts
  meanwhile lose their valid groups; after returning, run step 4 for those
  dates (without `--redo` it reads only the days that need it).

Upgrade notes for 018 (waiting for a lab result, `/opd`):
- 018 adds nullable columns: `opd_state.lab_waiting` (of
  `waiting_for_doctor`, those with a pending lab; CHECK `<= waiting_for_doctor`),
  `opd_state.longest_screen_wait_lab` and `opd_waiter.lab_pending_since`
  (RESTRICTED like the rest of the row), and creates
  `wait.opd_waiters_for_clinic` again with one more output column
  (`lab_pending_since`; same audit row, `EXECUTE` for `bkh_wait_app` only).
  The table grants of db/005 / db/010 cover the columns. Nothing is
  computed by the migration. The old worker and web app work with 018 (they
  leave the columns NULL; the new page shows "-" until the new worker has
  run). The new worker needs 018 (without it: `PG_42703`, nothing
  written), so **migrate first**.
- Rule ("รอผลแลป", header "Lab pending" of `scripts/lib/hosxp-opd.mjs`): a
  `lab_head` row of the visit with `item_count > 0`, `confirm_report <> 'Y'`
  and not rejected. The waiter list's `labPending` ("Lab ค้างผล" before)
  now follows the same rule: empty master orders (no items, never
  confirmed) no longer mark a visit.
- The visit query of the worker and the backfill gets one more lookup per
  visit, `lab_head lp` by `vn` (EXPLAIN on the live server: `DEPENDENT
  SUBQUERY`, `ref` on `o.vn` through the index on `vn`, 1 row). The plan
  check now requires exactly this lookup next to `lb` (db/017): step 3/10 of
  `server-upgrade.sh` (`--check-his-limit`) stops with exit 3 if the server
  plans it otherwise; then roll back and send the EXPLAIN of `VISITS_SQL` to
  the developers. The waiter details query no longer reads `lab_head`.
- No stored day changes; no backfill or recount is needed.

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/018_opd_lab_waiting.sql
npm run db:migrate                # must print "applying 018_opd_lab_waiting.sql ... ok"
# 2. new code (step 3/10 checks the new visit plan before anything else reads HOSxP)
bash scripts/server-upgrade.sh
# 3. HOSxP only, no writes: waiters.allMatch true; labWaiting <= waitingForDoctor per clinic
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run | grep -E '"(allMatch|labWaiting|boardLabWaiting|waitingForDoctor)"'
# 4. after the next cron run: no NULL left
sudo -u postgres psql -d bkh_wait -c "SELECT count(*) FILTER (WHERE lab_waiting IS NULL) AS unknown, sum(lab_waiting) AS lab, sum(waiting_for_doctor) AS doctor FROM wait.opd_state"
```

- Rollback: the previous code, **keeping 018** (the old `db:migrate` only
  warns that it has no file). The board then shows "-" in "รอผลแลป" until
  the new code is back.

Upgrade notes for 017 (total without lab, `/opd/history`):
- 017 adds three nullable columns to `opd_daily`: `steps_nolab_n`,
  `steps_nolab_total_sec` and `steps_nolab_at` (valid only when it equals
  `steps_at`). Nothing is computed by the migration: every stored day stays
  without the new figure until it is recomputed (step 4). The table grants of
  db/005 cover the columns. The old code (worker, backfill, web app) works
  with 017 and never writes them (a day that it finalizes or recounts has no
  valid no-lab figure afterwards). The new worker, backfill and web app need
  017 (without it: `PG_42703`, nothing written / 500), so **migrate first**.
- The visit query of the worker and the backfill gets one more lookup per
  visit: `EXISTS (SELECT 1 FROM lab_head lb WHERE lb.vn = o.vn)` through the
  `lab_head` index on `vn` (EXPLAIN on the live server: `DEPENDENT SUBQUERY`,
  `ref` on `o.vn`, 1 row, `Using index`). The plan check (`plan-check.mjs`)
  now requires exactly this lookup: step 3/10 of `server-upgrade.sh`
  (`--check-his-limit`) stops with exit 3 if the server plans it otherwise;
  then roll back and send the EXPLAIN of `VISITS_SQL` to the developers.
- Deploy after 21:00 or on a day off:

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/017_opd_steps_nolab.sql
npm run db:migrate                # must print "applying 017_opd_steps_nolab.sql ... ok"
# 2. new code (step 3/10 checks the new visit plan before anything else reads HOSxP)
bash scripts/server-upgrade.sh
# 3. HOSxP only, no writes: totals.serviceSteps has nolabN <= n and nolabTotal
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run --date=2026-11-30 | grep -E '"(n|nolabN|total|nolabTotal)"'
# 4. the stored days, month by month after 21:00 ("Recompute the steps of stored days")
umask 077 && set -o pipefail
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 --dry-run 2>&1 | tee -a logs/backfill-opd.log
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=2025-10-01 --to=2025-10-31 2>&1 | tee -a logs/backfill-opd.log
# ... every month up to yesterday, then check (no rows = every finalized day has a valid figure):
sudo -u postgres psql -d bkh_wait -c "SELECT visit_date, count(*) FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND steps_nolab_at IS DISTINCT FROM steps_at GROUP BY 1 ORDER BY 1"
```

- Until a day is recomputed, the page leaves it out of "รวม (ไม่มีแลป)" only
  and says on how many days it was computed. Days finalized by the new
  worker from step 2 on have it at once.
- Step 4 recounts the steps and the origins of these days from what HOSxP
  holds now, exactly like `--resteps` (their figures can change a little:
  run both SQL checks of "Upgrade notes for 012" afterwards). Each run needs
  the hospital's approval like the backfill.
- Rollback: the previous code, **keeping 017** (the old `db:migrate` only
  warns that it has no file). Days that the old code finalizes or recounts
  meanwhile lose their valid no-lab figure; after returning, run step 4 for
  those dates (without `--redo` it reads only the days that need it).

Upgrade notes for 016 (more merged clinics):
- 016 merges `009`, `022` and `035` into `001`, like 017 / 019 (few
  patients; the hospital decided on 2026-12-03). It also deletes the rows
  of 2025-10-01 .. 2025-11-30 in `opd_daily`, `opd_hourly` and
  `opd_daily_origin`: the backfill wrote them that day, before the rules
  existed. Migrate first: the running worker and web app read the rules
  at once (`merge rules 5`). Then update the code (the backfill now
  requires the five rules), backfill 2025-10 and 2025-11 again, and run
  `sync-opd.mjs --resteps=N` for the stored days since 2026-10-27.
- Rollback: remove the three rules ("Merge a clinic into another"); the
  deleted days can be backfilled again or restored from the backup made
  before the backfill.

Upgrade notes for 015 (HOSxP query safety) and 014 (merged clinics):
- Deploy both together; **this version is the minimum code for the OPD
  history backfill** (older code is not protected against slow queries and
  does not merge clinics). Migrate first (014, then 015), then the code,
  after 21:00 or on a day off. The new web app and worker both need 014
  (without it: 500 `INTERNAL` / `PG_42703`); the old code runs on both.
- 015 adds the table `his_guard` (sync role SELECT / INSERT / UPDATE; the
  web app none). Without it the new OPD worker stops before it reads
  HOSxP (`PG_42P01`). The old code ignores it.
- 014 adds `opd_clinic_config.merge_into` (NULL = no merge; CHECKs: format
  `^[0-9A-Za-z]{1,3}$`, not the clinic's own code), appends `merge_into`
  to the view `opd_clinic_catalog`, and sets `merge_into = '001'` for the
  clinics `017` and `019` (see "Merge a clinic into another" above). An
  existing `display_name` / `sort_order` / `visible` is kept; it works
  whether or not the clinics are in `his_opd_clinic`. Privileges do not
  change. The rules are read at the start of every OPD run, dry runs and
  backfills included (one read of `opd_clinic_config`); the ok line says
  `merge rules 2`.
- Stored days: the new web app hides rows of a merged clinic and does not
  add them to `001` when it reads, so where such rows were stored before
  the rule, those visits are in no room. A route stored before the rule is
  merged when it is used. Today's open rows are replaced by the next run.
  For finalized days, `--resteps` moves their steps and origins into
  `001` (`visits`, `seen` and segments stay as they were).

```bash
# 1. migrations only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/014_opd_clinic_merge.sql db/015_his_guard.sql
npm run db:migrate        # must print "applying 014_opd_clinic_merge.sql ... ok" and "applying 015_his_guard.sql ... ok"
sudo -u postgres psql -d bkh_wait -c "SELECT clinic_code, visible, merge_into FROM wait.opd_clinic_config WHERE merge_into IS NOT NULL ORDER BY 1"
# must list 017 and 019 with merge_into 001
# 2. new code. Step 3/10 runs sync-opd.mjs --check-his-limit before anything else reads HOSxP
bash scripts/server-upgrade.sh
curl -sk -o /dev/null -w '%{http_code}\n' https://127.0.0.1:84/api/opd/origins   # must be 401
# 3. watch the next cron runs: "opd sync ok", and no "skipped" / "WARNING" / "FAILED"
tail -n 5 logs/sync-opd.log; tail -n 3 logs/sync.log      # the OPD line ends with "merge rules 2, ... ms"
```

- **If `--check-his-limit` fails** (step 3/10 stops with "HOSxP statement
  limit check"; the line says `NOT IN FORCE` or `check FAILED: <code>`):
  the server does not stop our prepared statements. Roll back at once (below)
  and report the line. The new worker is never less safe than the old one,
  but the protection it was deployed for is missing. **Exit 3** (`plan
  refused`): the server plans a query differently from the allow-list. Do
  not run the backfill; the OPD worker keeps the stored routes for up to 7
  days. Send the EXPLAIN of `scripts/lib/hosxp-opd.mjs` ROUTE_SQL /
  VISITS_SQL for today to the developers.
- Also check by hand once, read only (`db-cli` or the HOSxP admin):
  `EXPLAIN` of `fetchDominantSpclty` (`scripts/lib/hosxp.mjs`, 365 days
  of `ipt`): it must use an index on `regdate` or read a small table; if it
  shows `ALL` on a large `ipt`, report it (the 10 s limit still stops it).
- The route cache (`opd_route`, 6 h) is unaffected: the new route query
  gives the same results.
- Rollback: the previous code (`8b86150`), **keeping 014 and 015** (the old
  `db:migrate` only warns that they have no file). The old code is **not
  protected against slow queries** (no statement limit, no plan check, no
  back-off): use it only for a short time, and **never run the backfill
  with it**. It does not merge: its worker writes `017` / `019` as their
  own rooms again, and its web app shows them. After returning to this
  version those rows are hidden again (not added to `001`); `--resteps`
  moves the steps and origins of the affected finalized days into `001`.
- Not changed by any rule (since 008, true for every hidden clinic): the
  public visit flow is the hospital total, see docs/api.md "Hidden and
  merged clinics". Merged clinics do not add to this: their waiting visits
  are on the board inside the target clinic.

Upgrade notes for 013 (off-site visits out of the waiting times):
- 013 allows the bucket `offsite` in `opd_flow` and adds
  `opd_state_origin.offsite` (default 0). Privileges do not change. The old
  code (`7109345`, worker and web app) works with 013. Without 013 the new
  worker stops (`PG_42703`, nothing written) and the new
  `/api/opd/origins` fails, so migrate first. Deploy after 21:00 or on a
  day off.
- **Tell the users of the central API first:** `/api/v1/opd/current` gets a
  new flow key and lower figures, and `/api/v1/opd/daily` changes for newly
  finalized and backfilled days ([`docs/api.md`](docs/api.md)).

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/013_opd_offsite.sql
npm run db:migrate                # must print "applying 013_opd_offsite.sql ... ok"
# 2. new code: worker, build, restart (also runs --resegment=30)
bash scripts/server-upgrade.sh
# 3. HOSxP only, no writes: origins.check must be "OK", flow.sum = flow.ovstCount = visitsRead,
#    and offsiteVisits = COUNT(*) of that day's ovst rows with at_hospital = 'N' (db-cli)
for d in "" "--date=2026-11-30"; do
  node --env-file=.env.sync scripts/sync-opd.mjs --dry-run $d | grep -E '"(check|sum|ovstCount|visitsRead|offsiteVisits|offsite)"'
done
# 4. steps and origins of the days that are already stored (2026-10-27 onwards)
node --env-file=.env.sync scripts/sync-opd.mjs --resteps=92 2>&1 | tee -a logs/sync-opd.log
```

- Check step 4 as in "Upgrade notes for 012": the log line
  (`resteps N day(s)`, `SKIPPED`) and both SQL checks. It reaches
  2026-10-27 until **2027-01-27**. It changes only the steps and origins.
  Frozen figures of these days may still include off-site visits. Step 2
  also recomputes the segments of the last 30 days without them, but not
  those of older days ([`docs/opd-history.md`](docs/opd-history.md)
  "ผู้รับบริการนอกสถานที่").
- Then make a **new backup** of `opd_daily`, `opd_hourly` and
  `opd_daily_origin` ("OPD history backfill" below, step 1: use a new file
  name, an older backup is from before step 4). **Only then** run the FY2569
  backfill. The minimum code for it is now **the version with 015**
  ("Upgrade notes for 015"): older code counts off-site visits (before
  013), is not protected against slow queries and does not merge clinics
  (014), and a written day is never written again.
- **Route cache:** `opd_route` and the active clinics are used for up to 6 h
  before the worker reads them again. Until then they come from the old
  code, where off-site visits without an exam lower a department's share
  (its route can be missing), and off-site exams can change a route or add
  an active clinic. The new code still leaves off-site visits out of every
  figure; only the clinic of visits that are not seen (live and when a day
  is finalized) and the list of clinics can differ. Steps, origins of
  finalized days, the dry run (it always reads the routes again) and the
  backfill (it has its own) do not use the cached routes to choose a
  clinic. A day finalized with the old routes keeps its `visits`. So:
  - **21:00 to midnight (recommended): no refresh needed.** At 06:00 a
    cache written by the old code is more than 6 h old, so that run reads
    the routes again before it finalizes the day.
  - Midnight to 06:00: run only the `UPDATE` below **before** step 2. No
    cron runs then, and the sync in step 2, which finalizes yesterday,
    reads the routes again.
  - Daytime: run both commands **after** step 2, or the live figures can
    use the old routes for up to 6 h.

```bash
sudo -u postgres psql -d bkh_wait -c "UPDATE wait.opd_route SET computed_at = computed_at - interval '7 hours'"
node --env-file=.env.sync scripts/sync-opd.mjs 2>&1 | tee -a logs/sync-opd.log   # must say "routes refreshed"
```

- Between the code update and the restart of the web app in step 2, the
  cron may run the new worker while the old web app is still running. It
  does not know `offsite`, so its `flow.total` (board and central API) is
  too low by that bucket until the restart.
- Rollback: go back to code `7109345`, **keep 013**, and run one sync with
  the old code after the restart:
  `node --env-file=.env.sync scripts/sync-opd.mjs`. Until then the
  `offsite` row of today makes the old web app's `flow.total` too low (at
  night until 06:00). The sync replaces the rows of today, and the old web
  app shows no earlier day after it. The old `db:migrate` only warns that 013 has no file.
  - The old code counts off-site visits again, also in the days that it
    finalizes: `visits`, `seen` and the registration → doctor waits of
    these days stay that way. The old worker sets `offsite` of the live
    origins to 0.
  - **Never run the backfill during a rollback.**
  - After returning to the new code, run `--resteps=N` for the days that
    the old code finalized or recomputed. Their origins look valid
    (`origins_at = steps_at`), so the SQL checks of 012 do **not** find
    them: note the dates of the rollback. The route cache needs the same
    care as above.

Upgrade notes for 012 (OPD figures by origin department, staff only):
- Additive: tables `opd_state_origin` and `opd_daily_origin` (app role
  SELECT only; sync role INSERT / DELETE, plus SELECT on the daily one) and
  the column `opd_daily.origins_at`. No HOSxP query is added or changed.
  **012 must be applied before the new OPD worker, backfill or web app
  runs** (otherwise the worker stops with `PG_42P01`, nothing written), so
  migrate first, as for 011. Deploy in this order, after 21:00 or on a day
  off:

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/012_opd_origin.sql
npm run db:migrate                # must print "applying 012_opd_origin.sql ... ok"
# 2. new code: worker, build, restart
bash scripts/server-upgrade.sh
curl -sk -o /dev/null -w '%{http_code}\n' https://127.0.0.1:84/api/opd/origins           # must be 401
curl -sk -o /dev/null -w '%{http_code}\n' https://127.0.0.1:84/api/opd/history/origins   # must be 401
# 3. origins.check must be "OK": live, and for one past day (HOSxP only, no writes)
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run | grep '"check"'
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run --date=2026-11-30 | grep '"check"'
# 4. steps and origins of the days that are already stored (2026-10-27 onwards)
node --env-file=.env.sync scripts/sync-opd.mjs --resteps=92 2>&1 | tee -a logs/sync-opd.log
```

- Read the log line of step 4 as described in "Upgrade notes for 011":
  `resteps N day(s)` must be all stored days, and for `resteps SKIPPED`
  days run it again or check them. It reaches 2026-10-27 only until
  **2027-01-27**. It recounts the steps too, from what HOSxP holds now, so
  step figures can change a little (and old results of the page are shown
  for about 10 s more). Then both of these must return no rows:

```bash
# finalized rows without valid origins (they must be computed WITH the steps)
sudo -u postgres psql -d bkh_wait -c "SELECT visit_date, count(*) FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND origins_at IS DISTINCT FROM steps_at GROUP BY 1 ORDER BY 1"
# origins whose steps do not add up to their room
sudo -u postgres psql -d bkh_wait -c "SELECT d.visit_date, d.clinic_code FROM wait.opd_daily d LEFT JOIN wait.opd_daily_origin o USING (visit_date, clinic_code) WHERE d.origins_at = d.steps_at GROUP BY d.visit_date, d.clinic_code HAVING coalesce(sum(o.steps_n), 0) <> d.steps_n OR coalesce(sum(o.step_wait_screen_sec + o.step_screen_sec + o.step_wait_doctor_sec + o.step_doctor_sec + o.step_wait_rx_sec), 0) <> d.step_wait_screen_sec + d.step_screen_sec + d.step_wait_doctor_sec + d.step_doctor_sec + d.step_wait_rx_sec"
```

- The FY2569 history ("OPD history backfill" below) now needs 013 first:
  see "Upgrade notes for 013".
- Rollback: go back to code `ddd1774` and **keep 012** (the old
  `db:migrate` only warns that 012 has no file). The old worker and web app
  do not use it:
  - the live rows stay as they were, but the new code ignores rows that are
    not from the latest sync;
  - days finalized by the old code keep `origins_at` NULL, also those that
    the new code had already synced (open days never have origins);
  - the old `--resteps` changes `steps_at` but not `origins_at`, so the old
    origins of these days no longer count as valid (`origins_at` must equal
    `steps_at`). `--resegment` does not matter: origins hold no segments.

  After returning to the new code, run `--resteps=N` (within 92 days) and
  both checks again. Until then `/api/opd/history/origins` leaves these days
  out and counts them (`daysWithOrigins`). Never run the backfill during a
  rollback.

Upgrade notes for 011 (service steps on `/opd/history`):
- Additive: new columns of `opd_daily` only (the table grants of 005 cover
  them). **011 must be applied before the new OPD worker, backfill or web
  app runs.** `server-upgrade.sh` updates the code several minutes before it
  migrates, so cron runs in between would fail (`PG_42703`, nothing written;
  the board gets no new data until a run after the migration). So migrate
  first; the old code works with the new columns. Deploy in this order,
  after 21:00 or on a day off (no OPD cron after 20:55, little HOSxP load):

```bash
# 1. migration only: the old code and its cron keep running
cd /var/www/wait && git fetch origin main
git checkout origin/main -- db/011_opd_service_steps.sql
npm run db:migrate                # must print "applying 011_opd_service_steps.sql ... ok"
# 2. new code: worker, build, restart
bash scripts/server-upgrade.sh
# 3. compare totals.serviceSteps of one past day with db-cli (HOSxP only, no writes)
node --env-file=.env.sync scripts/sync-opd.mjs --dry-run --date=2026-11-30
# 4. steps of the days that are already stored
node --env-file=.env.sync scripts/sync-opd.mjs --resteps=92 2>&1 | tee -a logs/sync-opd.log
# 5. the history now needs 012 and 013 first: "Upgrade notes for 013"
```

- Step 4 changes only the step columns of finalized days and also does a
  normal sync of today. The stored days start on 2026-10-27: on 2026-12-01
  that is 35 days back, and `--resteps=92` still reaches it until
  **2027-01-27**. Steps of later days are written when they are finalized.
  Read the log line: `resteps N day(s)` must be all of these days, and
  `resteps SKIPPED <day> <reason>` lists days that were not changed
  (`COUNT_MISMATCH`, `NO_VISITS`, `NONE_SEEN`: probably a bad HOSxP read).
  Run step 4 again for those, or check them with `db-cli`. This must
  return no rows:

```bash
sudo -u postgres psql -d bkh_wait -c "SELECT visit_date, count(*) FROM wait.opd_daily WHERE finalized_at IS NOT NULL AND steps_at IS NULL GROUP BY 1 ORDER BY 1"
```

- Resteps comes before the backfill so that it reads only the days that are
  already stored. The backfill writes the steps and origins (012) of its own
  days. **Never run the backfill with code from before 013:** its days would
  include off-site visits (before 012 they would have no origins, and
  before 011 no steps either), it does not write existing days again, and
  `--resteps` reaches only the last 92 days.
- Rollback: go back to the old code and **keep the columns**. The old worker
  and web app do not use them (the old `db:migrate` only warns that 011 has
  no file). Open days never have steps (they are written when the day is
  finalized), so days finalized by the old code keep `steps_at` NULL, also
  days that the new code had already synced. After returning to the new
  code, run `--resteps=N` (within 92 days) to fill them; until then the
  page counts them as days without steps.

Upgrade notes for 010 (OPD waiters, HN):
- Additive: new table `opd_waiter` and function `opd_waiters_for_clinic`
  (sync role INSERT / DELETE only, app role EXECUTE only). The OPD worker
  fills it on its next run (`server-upgrade.sh` migrates, then the cron).
- **Backups:** from now on the PostgreSQL database (and its backups) also
  holds the HN and queue number of **today's OPD waiters** (replaced every
  5 min; the rows of the last evening run stay until the first morning
  run, but are never shown for another day). Keep backups as protected as
  HOSxP's.
- Audit of waiter views:
  `SELECT at, actor, entity_id AS clinic, detail->>'rows' AS rows FROM wait.audit_log WHERE action = 'opd_waiter.view' ORDER BY at DESC LIMIT 50;`

Upgrade notes for 006 (bed HN):
- Additive: new tables `bed_slot`, `bed_occupant`, function
  `bed_occupants_for_ward`. The app needs 006 before it starts (the board
  reads `bed_slot`) — the script migrates before the restart.
- From now on the PostgreSQL database (and its backups) holds the HN of
  current inpatients. Keep backups as protected as HOSxP's.
- Audit of HN views:
  `SELECT at, actor, entity_id AS ward, detail->>'rows' AS rows FROM wait.audit_log WHERE action = 'view_hn' ORDER BY at DESC LIMIT 50;`

### Env files (both mode 0600, never committed)

| file | used by | holds |
|---|---|---|
| `.env` | web app (Next reads it), `db:migrate` | `WAIT_DATABASE_URL` (role `bkh_wait_app`), `WAIT_MIGRATE_DATABASE_URL` (owner), `AUTH_SECRET` (or older `WAIT_SESSION_SECRET`), `WAIT_ACCESS_CODE_SECRET`, `AUTH_PLKHEALTH_*`, `AUTH_ADMIN_SUBS`, `AUTH_BOOTSTRAP_ADMIN_FNAMES`, `WAIT_USERS`, `WAIT_API_KEYS`, `WAIT_API_CORS_ORIGINS`, `AUTH_COOKIE_INSECURE` |
| `.env.sync` | sync worker only | `HIS_HOST/PORT/USER/PASSWORD/DATABASE`, `WAIT_SYNC_DATABASE_URL` (role `bkh_wait_sync`) |

### Sync workers (beds every 5 min, OPD every 5 min 06:00-20:55)

```cron
*/5 * * * * cd /var/www/wait && /usr/bin/node --env-file=/var/www/wait/.env.sync scripts/sync-hosxp.mjs >> /var/www/wait/logs/sync.log 2>&1
```

Each run logs one line (`sync ok: run N, 8 ward(s), ...` or
`sync FAILED: HIS_ECONNREFUSED`) and writes a `wait.sync_run` row. Failures
never contain hosts or passwords. `--dry-run` reads HOSxP only and prints
the aggregates. The board flags data older than 20 minutes as stale (three
missed runs; also safe while an old every-15-min cron line is still in place).

```cron
*/5 6-20 * * * cd /var/www/wait && /usr/bin/node --env-file=/var/www/wait/.env.sync scripts/sync-opd.mjs >> /var/www/wait/logs/sync-opd.log 2>&1
```

OPD runs log `opd sync ok: run N, <date>, 14 clinic(s), waiting W, seen S ...`
(own advisory lock, `sync_run.job = 'opd'`). The first run of a day finalizes
the earlier open days of `opd_daily`; `--backfill=N` fills up to 92 past days
that have no rows yet. `--resteps=N` (1-92) recomputes only the service
steps (db/011, with their no-lab total of db/017) and origins (db/012) of
finalized days ("Upgrade notes for 011" and "012"; older days:
`backfill-opd.mjs --steps-only`). Other lines: `opd sync skipped: ...` (another run holds
the HOSxP lease, or a back-off after a slow HOSxP; nothing written, the
board turns stale after 15 min) and `opd sync WARNING: routes ...` (stored
routes used): see "HOSxP query safety". `--check-his-limit` is the deploy
check of the statement limit.

### OPD history backfill (one time, `scripts/backfill-opd.mjs`)

Fills past days (from 2025-10-01) that have no `opd_daily` row yet. It
**writes only `opd_daily`, `opd_hourly` and `opd_daily_origin`** (no
`sync_run`, so the "last sync" of the board does not change). It needs
migrations 011 to 015 **and the code that came with 015** (or later), see
"Upgrade notes for 015". Every run, dry runs included, reads the merge
rules of db/014 and db/016 from PostgreSQL first and refuses to start
(exit 2) unless `017`, `019`, `009`, `022` and `035` are merged into `001`;
the log has only their number (`merge rules: 5`). Days with any `opd_daily` row are never touched
(only `--steps-only` recounts the steps of stored days: next section).

**HOSxP is the hospital's live server: every run needs the hospital's
approval, and a run of more than 31 days (`--max-days=N`, up to 366),
dry runs included, needs the hospital's explicit approval for that range.**
Before the first day is read, a preflight runs EXPLAIN for every route
window and every day of the run and stops (exit 1, `preflight REFUSED ...`,
nothing read or written) unless all plans are allowed. The plans are
checked again before each window and each day. The run stops by itself
(`backfill STOPPED at <day>: ... took N ms`, exit 1, nothing more written)
when the routes of a window take more than 5 s or the read of a day more
than 3 s, also when they succeeded. The log has every duration
(`routes ...: N ms`, `read=N ms` per day) and their maximum
(`durations: ...`). Every statement is stopped by the server after 10 s.
Procedure: the dry run of 7 days, compare it, then the real runs month by
month (each a separate approval), checking the log of each. Each day is one short transaction that
only tries the sync-opd lock. The cron can stay on, but do not run
`sync-opd.mjs --backfill` at the same time: it lists the missing days
before it takes the lock.

1. Back up the three tables first (local `postgres` login, no password in the
   command):

```bash
cd /var/www/wait && umask 077
sudo -u postgres pg_dump -d bkh_wait -Fc -t wait.opd_daily -t wait.opd_hourly -t wait.opd_daily_origin > ~/opd-history-before-$(date +%F).dump
```

2. Dry run of 7 days (HOSxP, aggregates only; PostgreSQL only for the
   merge rules), then the real runs, one month at a time. Every run, dry runs
   included, is refused Mon-Fri 07:00-17:00 (`--allow-office-hours`
   overrides this); a longer run stops by itself before the first day after
   07:00. Start in the evening, in `tmux` or `screen`. The log files hold
   clinic codes and counts: `umask 077` keeps them private:

```bash
cd /var/www/wait && umask 077 && set -o pipefail   # otherwise `| tee` hides a failed run
node --env-file=.env.sync scripts/backfill-opd.mjs --from=2025-10-01 --to=2025-10-07 --dry-run 2>&1 | tee -a logs/backfill-opd.log
# then month by month (each needs the hospital's approval):
node --env-file=.env.sync scripts/backfill-opd.mjs --from=2025-10-01 --to=2025-10-31 2>&1 | tee -a logs/backfill-opd.log
node --env-file=.env.sync scripts/backfill-opd.mjs --from=2025-11-01 --to=2025-11-30 2>&1 | tee -a logs/backfill-opd.log
# ... the last month: --to = yesterday at the latest
```

3. After a stop or an error (`backfill FAILED at <day>: <code>` or
   `STOPPED`), run the **same command** again: finished days are skipped.
   After `STOPPED` (slow HOSxP), `HIS_STATEMENT_TIMEOUT`,
   `HIS_CLIENT_TIMEOUT` or `HIS_QUERY_KILLED`, wait and ask the hospital
   before the next run. `preflight REFUSED`: do not run it; send the
   lines to the developers. `LOCK_BUSY` = the
   sync-opd lock stayed busy for about 1 min. `CHECK` days were **not
   written**: `NO_VISITS`, `NO_CLINIC` or `NONE_SEEN` on a weekday (a
   holiday or a bad read), or `COUNT_MISMATCH` (the visits read differ from
   `COUNT(*)` of `ovst`). Compare them with the holiday calendar; a rerun
   tries them again. Weekend days without visits or clinics are `empty`
   (no row). `OFFSITE_ONLY` on a weekday: nobody was seen in the hospital,
   and the exams that were read are all off-site (or every visit is). It is
   **written** with `seen` = 0, or is `empty` without a clinic. Check these
   days in the dry run, before they are written.
4. Check the result. Every day, every month and the whole run (`run:`) end
   with the hospital-wide service steps: `steps n=... base=... waitScreen=...
   ... total=...` (base = visits seen, then average minutes over the n
   visits). The dry run prints the same figures, so compare them with
   `db-cli` **before** the real run: a written day is never touched again,
   and `--resteps` reaches only 92 days back. All these lines cover only the
   days written by that run (in a dry run: the days it would write). Days that
   already existed are extra in this query, but **not** in a dry run, which
   never reads PostgreSQL. `offsite=` is the number of all visits marked as
   off-site: they are part of `ovst=` but of no other figure. `originRows=` is only the number of
   `opd_daily_origin` rows of the day; the log has no figures by origin.
   Run both checks of "Upgrade notes for 012" too. `complete` must be `t` in every month:

```bash
sudo -u postgres psql -d bkh_wait -c "SELECT to_char(visit_date, 'YYYY-MM') AS month, count(DISTINCT visit_date) AS days, sum(visits) AS visits, sum(seen) AS seen, bool_and(finalized_at IS NOT NULL AND segments_at IS NOT NULL AND steps_at IS NOT NULL AND origins_at = steps_at AND steps_nolab_at = steps_at) IS TRUE AS complete FROM wait.opd_daily WHERE visit_date >= '2025-10-01' GROUP BY 1 ORDER BY 1"
```

Clinics and routes come from the 28 days ending with each 7-day chunk
(chunks count from 2025-10-01, so splitting a run does not change them),
plus any clinic with a doctor exam that day, so clinics closed since then
are kept. Not reconstructed: the live queue (`opd_state`, `opd_waiter`),
`opd_flow`, and old department names (today's names are used). Values are
what HOSxP holds now, including later edits.

### Recompute the steps of stored days (`backfill-opd.mjs --steps-only`)

For days that are **already stored**, e.g. after a new step figure (017
"รวม (ไม่มีแลป)", 019 "แบบจังหวัด", 020 "เวลาแลป", 021 filters of the steps) or a merge rule, when `sync-opd.mjs --resteps` (92 days)
does not reach them. It never adds a day. For every day of `--from..--to`
whose `opd_daily` rows are all finalized, it reads the day from HOSxP like
the backfill and writes **only** the step columns (db/011), their no-lab
total (db/017), the provincial groups (db/019), the lab turnaround (db/020,
`opd_daily_lab`), the per-clinic groups (db/021, `opd_daily_clinic_group`)
and the origins (db/012) of that day, from that one recount,
in one short transaction under the sync-opd lock, like `--resteps`:
`visits`, `seen`, wait segments, `opd_hourly`, `finalized_at` and
`updated_at` do not change, no `opd_daily` row is added or deleted. The origins are
rewritten with the steps because they must add up to them
(`origins_at = steps_at`).

```bash
node --env-file=.env.sync scripts/backfill-opd.mjs --steps-only --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run] [--redo] [--allow-office-hours] [--max-days=N]
```

- **Which days:** without `--redo` only the days whose no-lab figures,
  groups, lab turnaround or per-clinic groups are not valid yet
  (`steps_nolab_at`, `groups_at`, `lab_tat_at` or `clinic_groups_at` is not
  `steps_at`), so after a stop the
  same command continues; `--redo` recounts every stored finalized day of
  the range. Days without rows (`missing`: use the backfill) and days with
  an open row (`open`: today, or not finalized yet) are not read. The first
  line says how many days it will read.
- **Safety, as the backfill** (same approval rules): at most 31 days per
  run (`--max-days`), refused Mon-Fri 07:00-17:00 and stops before the first
  day after 07:00 (`--allow-office-hours` overrides), 10 s statement limit,
  preflight EXPLAIN of the visit query of every day before the first read
  (`preflight REFUSED`: nothing read or written), the plan checked again
  before each day, and `STOPPED` when a day's read takes more than 3 s.
  It reads only the visit query and `COUNT(*)` of each day (no route query).
- **HOSxP guard:** a real run (not `--dry-run`) takes the OPD worker's guard
  (`his_guard` job `opd`, db/015) for the whole run and renews its 15 min
  lease before each day: it does not start while the cron worker reads
  HOSxP or backs off after a slow HOSxP (`backfill steps only skipped: ...`,
  exit 1, nothing read), and the OPD cron runs are skipped meanwhile, so run
  it after 21:00. After a timeout, a killed query, a lost connection or
  `STOPPED`, the guard backs off (15, 30, 60 min) for the worker too.
- **Not written, listed as `CHECK`:** `COUNT_MISMATCH`, `NO_VISITS`,
  `NONE_SEEN` (the rules of `--resteps`): the stored figures of that day stay.
- The dry run reads PostgreSQL (merge rules and the list of stored days,
  read-only) and HOSxP, and writes nothing. Each day's line and the
  `month` / `run:` lines have the hospital-wide steps of the recount
  (`steps n=... total=... nolab n=... total=...`), the last line
  `summary (steps only): written=N done=N missing=N open=N check=N`.
- HOSxP load: per day two EXPLAINs, the visit query (one day of visits, one
  lookup by `vn` per table and visit) and one `COUNT(*)`, with a 0.5 s pause
  between days: about the load of one finalized day of the cron worker per
  day read.
- Afterwards: both SQL checks of "Upgrade notes for 012", and the checks of
  "Upgrade notes for 017", "Upgrade notes for 019", "Upgrade notes for
  020" and "Upgrade notes for 021" (step 4).
- Refused (exit 2, nothing read) without db/019, db/020 or db/021.

## Migrations

`db/NNN_name.sql`, applied in order by `npm run db:migrate` (one
transaction per file, checksums in `wait.schema_migrations`). Never edit an
applied file — add a new number. `db/setup.sql` is the one-time
database/role creation run by `scripts/db-setup.sh`; `db/sync-role.sql`
(via `scripts/db-sync-role.sh`, as postgres) creates the sync role, which
the owner role may not do.
