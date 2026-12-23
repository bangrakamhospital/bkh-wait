# bkh-wait API

All endpoints live under `/api`, return JSON and use the types in
`src/lib/beds/types.ts`. Only aggregate counts, ward configuration,
refer-back metadata and the public bed layout (bed numbers + occupied flag)
cross the API — never patient names, CID or AN. The ONE exception is the
HN per bed of `GET /api/beds/occupants` and the HN of a clinic's OPD
waiters of `GET /api/opd/waiters`: logged-in `staff` only, every view
written to the audit log (see "Bed occupants" and "OPD waiters"). The OPD
figures by origin department are aggregates without HN, also for
logged-in `staff` only (see "OPD origins").

## Conventions

- **Errors** always have the shape `{ "error": string, "code": string }`
  (`error` is a Thai message safe to show in the UI).

  | HTTP | `code`                    | meaning                                                          |
  | ---- | ------------------------- | ---------------------------------------------------------------- |
  | 400  | `VALIDATION`              | bad body / query; `error` names the field                        |
  | 401  | `UNAUTHENTICATED`         | not logged in / session expired, or wrong username/password      |
  | 403  | `FORBIDDEN`               | role not allowed, or cross-site request blocked                  |
  | 404  | `NOT_FOUND`               | refer request id / ward does not exist                           |
  | 409  | `INVALID_TRANSITION`      | status change not allowed from the current status                |
  | 415  | `UNSUPPORTED_MEDIA_TYPE`  | write request without `Content-Type: application/json`           |
  | 429  | `TOO_MANY_ATTEMPTS`       | reserved (sign-in limits now come back as `/login?code=rate_limited_N`) |
  | 503  | `AUTH_NOT_CONFIGURED`     | `AUTH_SECRET` / `WAIT_SESSION_SECRET` (or the access-code key) not set — login disabled |
  | 503  | `AUTH_STORE_UNAVAILABLE`  | user store (PostgreSQL) unreadable — access refused (fail closed) |
  | 409  | `CONFLICT`                | admin change not allowed (own account, env admin, last admin, too many codes) |
  | 503  | `WAIT_DB_NOT_CONFIGURED`  | PostgreSQL (`WAIT_DATABASE_URL`) not set — refer/config features off |
  | 429  | `RATE_LIMITED`            | central API: too many calls for this key / failed keys from this IP; bed occupants, OPD waiters and OPD origins: too many calls for this user; `Retry-After` |
  | 503  | `SYNC_NOT_READY`          | no successful HOSxP sync yet (board has no data)                 |
  | 503  | `API_NOT_CONFIGURED`      | central API: `WAIT_API_KEYS` not set                             |
  | 500  | `INTERNAL`                | anything else                                                    |

- **Writes** (`POST`, `PUT`, `PATCH`) must send
  `Content-Type: application/json` from a page of this site: the `Origin`
  header must match the host (else 403). The session cookie is `httpOnly`;
  plain `fetch(url, { method, headers, body })` sends it (same-origin).
- Timestamps are ISO 8601 strings in UTC (`...Z`). Show them in Asia/Bangkok.
- Responses are `Cache-Control: private, no-store` unless stated otherwise.

## Auth

Sign-in uses Auth.js (next-auth v5), the same design as bkh-kpi (:82):

| method | how | session role |
| --- | --- | --- |
| Provider ID (PLK Health ID / MOPH Provider ID, OIDC) | button on `/login`; org allow-list `AUTH_PLKHEALTH_ALLOWED_ORGS` (empty = denied); new accounts wait for approval at `/admin/users` | `staff` or `admin` (from `wait.app_user`; `AUTH_ADMIN_SUBS` = always admin) |
| access code (outsiders) | "รหัสสำหรับบุคคลภายนอก" on `/login`; per-person code issued at `/admin/access-codes` (default 7 days, max 90) | `partner`, always |
| backup account (`WAIT_USERS`) | collapsed "บัญชีสำรอง" on `/login` | as configured: `admin` / `staff` / `partner` |

| role      | can                                                                 |
| --------- | ------------------------------------------------------------------- |
| `admin`   | everything `staff` can + `/admin/*`, `/api/admin/*`                 |
| `staff`   | refer list, create, any status change, departments, bed and OPD waiter HN (audited), OPD origins |
| `partner` | boards; list / create own requests, cancel only its own; **never HN** or OPD origins (403) |

- Session: encrypted cookie `__Secure-bkh-wait.session-token` (no prefix when
  cookies are insecure), absolute lifetime 8 h. Role and validity are
  re-read from env + PostgreSQL on **every** request: rejecting a user,
  changing a role, revoking a code or removing a `WAIT_USERS` entry applies
  on the next request.
- Endpoints `/api/auth/*` are Auth.js (`csrf`, `providers`, `signin/*`,
  `callback/*`, `signout`, `session`); browsers use `next-auth/react`
  `signIn` / `signOut` (CSRF token flow). `/auth/callback` is the redirect
  URI registered at the IdP and forwards to `/api/auth/callback/plkhealth`.
- Failed sign-ins redirect to `/login?error=<type>&code=<code>` (codes in
  `src/lib/auth/messages.ts`); 5 failed passwords per IP+user / 5 min and 5
  failed access codes per IP / 5 min, then `code=rate_limited_<minutes>`.
- Logins, logouts and admin actions are written to `wait.audit_log`
  (`auth.*`, `user.update`, `access_code.create|revoke`).
- `503 AUTH_STORE_UNAVAILABLE`: the user store (PostgreSQL) could not be
  read, so access is refused (fail closed).

### `GET /api/session`
200 `{ "user": { "username": string, "name": string, "role": "admin" | "staff" | "partner", "provider": "sso" | "code" | "local", "expiresAt"?: string } | null }`
— `username` is the principal id (`sso:<sub>`, `code:<id>` or the
`WAIT_USERS` name); `expiresAt` only for access codes.

### Admin (role `admin`; writes same-origin + `application/json`)
- `GET /api/admin/users` -> `{ users: AdminUser[], me: { sub } }`
- `PATCH /api/admin/users/{sub}` `{ status?: "pending"|"approved"|"rejected", role?: "admin"|"staff" }`
  -> `{ user }`; 409 `CONFLICT` for own account, `AUTH_ADMIN_SUBS` accounts
  and removing the last approved admin
- `GET /api/admin/access-codes` -> `{ codes }` (never hashes / plaintext)
- `POST /api/admin/access-codes` `{ name, org, expiresOn: "YYYY-MM-DD" }`
  -> 201 `{ code, plaintext }` — the only time the code is shown
- `DELETE /api/admin/access-codes/{id}` -> `{ code }` (revoked; row kept)

## Board (public)

### `GET /api/board`
200 `BedBoard`. Public (aggregate counts only).
`Cache-Control: public, max-age=15, stale-while-revalidate=45`; the server
also memoises the board for 10 s.

Source: PostgreSQL only — the last successful run of the HOSxP sync worker
(`scripts/sync-hosxp.mjs`, every 5 min). The web app never queries HOSxP.
Well newborns (born here, `ipt_admit_type_id = 4`) share the mother's bed
and are left out of every bed figure (README "Bed definitions"); a sick
baby admitted in its own right is counted.
- `asOf`: finish time of that sync run (ISO, UTC).
- `stale`: `true` when `asOf` is older than 30 minutes (sync not running);
  the UI shows a warning next to the timestamp.
- 503 `SYNC_NOT_READY` before the first successful sync,
  503 `WAIT_DB_NOT_CONFIGURED` without PostgreSQL.

Which wards: HOSxP `ward.ward_active = 'Y'`, minus **virtual** wards
(`ward_config.is_virtual`; ward 17 Home Ward by default) and wards hidden with `visible = false`.
Virtual wards appear nowhere: not in `wards`, `departments`, `bySpclty` or
`totals`. Order: `ward_config.sort_order`, then ward code.

Per ward (`WardOccupancy`):

| field             | meaning                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `wardName`        | `ward_config.display_name`, else HOSxP `ward.name`                                               |
| `beds`            | เตียงทั้งหมด: `ward_config.bed_capacity`, else physical beds (HOSxP `bedno` ⨝ `roomno` per `roomno.ward`), else `ward.bedcount` |
| `occupied`        | patients currently admitted: `ipt.dchdate IS NULL` or a discharge date + time still ahead of now (planned discharge entered ahead), admitted within the last 180 days (older never-discharged rows are data-entry leftovers) |
| `occupiedNoBed`   | patients without a bed of their own: `occupied` − distinct `iptadm.bedno` in use                 |
| beds in use       | เตียงคนนอน = `occupied - occupiedNoBed` (not a field; compute in the UI)                          |
| `available`       | เตียงว่าง = `max(beds - (occupied - occupiedNoBed), 0)`                                          |
| `occupancyPct`    | `(beds - available) / beds * 100`, 1 decimal, 0 when `beds = 0`                                  |
| `admittedToday`   | `ipt.regdate = today`                                                                            |
| `dischargedToday` | `ipt.dchdate = today` and the discharge time has passed                                          |
| `referWaiting`    | refer-back requests with status `waiting` for this ward (0 without PostgreSQL)                   |
| `departmentCode`  | the group in `departments[]` this ward belongs to (see below)                                    |
| `byDepartment`    | current patients of the ward split by HOSxP `ipt.spclty` (most first)                            |
| `bedSlots`        | the physical beds (`BedSlot[]`), see below — public, no patient data                             |

`bedSlots[]` (`BedSlot`): every HOSxP bed of the ward (`bedno` ⨝ `roomno`
on `roomno.ward`), ordered by `roomno`, `bed_order` (empty last), `bedno`.
`bedno` (HOSxP bed code, e.g. `"Y03"`), `bedName` (`bedno.bedname`, else
`bedno` — HOSxP has no bed names today), `roomName` (`roomno.name`) and
`occupied`: a current inpatient of this ward has this bed in `iptadm.bedno`
(the same set as beds in use, so `count(occupied) = occupied - occupiedNoBed`).
Patients without a bed of their own are not placed on any slot.
`bedSlots.length` is the HOSxP bed count and can differ from `beds` when
`ward_config.bed_capacity` overrides it. Written by the bed sync
(`wait.bed_slot`), same `asOf`.

`departments[]` (`DepartmentOccupancy`) — the bed departments (แผนก):
- ward with `ward_config.department_code` → that department (`wait.department`);
- ward with a `ward_config` row but no department → `"_none"` / `"ไม่ระบุแผนก"`;
- ward without a `ward_config` row → its most frequent
  `spclty` over the last year, code `"sp-<spclty>"` (e.g. `"sp-01"` อายุรกรรม).

Sums over its wards (`beds`, `occupied`, `occupiedNoBed`, `available`,
`referWaiting`), `occupancyPct` from the sums, `byDepartment` merged.
Ordered by `department.sort_order`; fallback groups after configured ones,
`"_none"` last.

`bySpclty`: hospital-wide current patients by spclty (shown wards only).
`totals`: sums over `wards`; `totals.referWaiting` counts every waiting
request, including those without a ward.

### `GET /api/trend?hours=24&ward=01`
`hours`: integer 1–168 (default 24). `ward` optional.
200 `{ "hours": number, "configured": boolean, "points": OccupancyPoint[] }`
— ordered by `at`, then `wardCode`; one point per ward every 15 minutes
(virtual / hidden wards excluded), written by the sync worker. `occupied` = patients in the ward,
`beds` = capacity at that time, `bedsInUse` = beds in use (เตียงคนนอน) at
that time, `null` for points taken before migration 002. Without PostgreSQL: `configured: false`,
`points: []` (not an error). `Cache-Control: public, max-age=60`.

## Bed occupants (staff only, HN)

### `GET /api/beds/occupants?ward=01` (role `staff`)
Who lies in which bed of one ward — for the 3D bed scene: a staff member
taps a bed and sees the patient's HN.

200
```json
{
  "wardCode": "01",
  "asOf": "2026-11-26T03:15:04.120Z",
  "occupants": [
    { "bedno": "040", "bedName": "040", "hn": "<HN>", "admitDate": "2026-11-20",
      "lengthOfStayDays": 6, "spcltyName": "อายุรกรรม" }
  ]
}
```
`occupants` (`BedOccupant[]`) in `bedSlots` order; match them to the slots
by `bedno`. `lengthOfStayDays` = today (Asia/Bangkok) − `admitDate`.
`asOf` = the same bed sync as the board.

| status | when |
| ------ | ---- |
| 401 `UNAUTHENTICATED` | no / expired session |
| 403 `FORBIDDEN` | role `partner`, or a cross-site request (`Sec-Fetch-Site` other than `same-origin`/`none`, or a foreign `Origin`) |
| 400 `VALIDATION` | `ward` missing or not 1–4 letters/digits |
| 404 `NOT_FOUND` | ward not on the board (unknown, inactive, hidden or virtual) |
| 429 `RATE_LIMITED` | more than 30 calls per minute for this user; `Retry-After` |
| 503 | `SYNC_NOT_READY` / `WAIT_DB_NOT_CONFIGURED` |

Privacy rules:
- **HN is visible only to logged-in `staff`.** Never in `/api/board`, the
  trend, snapshots, the daily census or the central API (`/api/v1/*`).
- **Every view is audited.** The web app's database role cannot read
  `wait.bed_occupant`; it can only call `wait.bed_occupants_for_ward(ward,
  actor)` (db/006, `SECURITY DEFINER`), which returns the rows and appends
  one `wait.audit_log` row (`actor` = username, `action` = `view_hn`,
  `entity` = `ward`, `entity_id` = ward code, `detail.rows` = rows
  returned) in the same statement. The audit row never contains an HN.
  Review: `SELECT at, actor, entity_id, detail FROM wait.audit_log WHERE action = 'view_hn' ORDER BY at DESC;`
- `Cache-Control: private, no-store`, `Vary: Cookie`; never cached on the
  server (no memo). Fetch it when a bed is tapped, keep it in component
  state only (no localStorage / URL), drop it when the scene closes.
- Only the HN is stored (no AN, name or CID); the table is replaced on every
  bed sync, so discharged patients disappear within 5 minutes. Database
  backups now contain current inpatient HNs — protect them like HOSxP backups.

## Departments (bed grouping)

### `GET /api/departments` (public)
```json
{
  "departments": [
    { "departmentCode": "med", "name": "อายุรกรรม", "sortOrder": 10, "wardCodes": ["01", "02"] }
  ],
  "wards": [
    {
      "wardCode": "01", "hisName": "…", "hisBeds": 60,
      "displayName": null, "bedCapacity": null,
      "visible": true, "isVirtual": false, "sortOrder": 10,
      "departmentCode": "med"
    }
  ]
}
```
`wards` lists every active HOSxP ward as of the last sync (virtual ones included, so staff can
see / change the flag). 503 `WAIT_DB_NOT_CONFIGURED` without PostgreSQL.

### `PUT /api/departments` (role `staff`)
Body — the full department list plus any wards to change:
```json
{
  "departments": [
    { "departmentCode": "med", "name": "อายุรกรรม", "sortOrder": 10 }
  ],
  "wards": [
    { "wardCode": "01", "departmentCode": "med", "displayName": null,
      "bedCapacity": null, "visible": true, "isVirtual": false, "sortOrder": 10 }
  ]
}
```
- `departmentCode`: `^[a-z0-9][a-z0-9_-]{0,19}$` (so `_none` is reserved), unique;
  `name` 1–60 chars; `sortOrder` integer (default list position × 10).
- Departments not in the list are **deleted**; their wards get no department.
- Each ward in `wards` is upserted (must be an active HOSxP ward; its
  `departmentCode` must be in `departments` or `null`). Omitted ward fields
  default to: `displayName`/`bedCapacity` `null`, `visible` `true`,
  `isVirtual` `false` (`true` for ward 17), `sortOrder` list position × 10.
  Wards not listed keep their current config.
- 200 = same shape as `GET`. Audit-logged.

## Refer-back requests (login required)

Status flow:

```
waiting ──► accepted ──► admitted
   │            │
   └──► cancelled ◄┘          (admitted and cancelled are final)
```

`waitMinutes`: requested → admitted (admitted), requested → cancelled
(cancelled), otherwise requested → now.

`mine`: `true` when the logged-in account created the request (computed
per session on every response; the creator's username is never sent). The
UI shows "ยกเลิก" to `partner` accounts only on rows with `mine: true`.

### `GET /api/refer`
Query (all optional): `status` comma list, e.g. `waiting,accepted` (default
all) · `ward` ward code · `days` requested within the last N days, 1–365
(default 30) · `limit` 1–500 (default 200).

200 `{ "requests": ReferBackRequest[] }`, newest first. A `partner` account
sees only the requests it created (always `mine: true`); `staff` sees all.
401 when not logged in, 503 `WAIT_DB_NOT_CONFIGURED`.

### `POST /api/refer` (roles `staff`, `partner`)
```json
{
  "caseRef": "string, 1-60 chars, required",
  "fromHospital": "string, 1-120 chars, required",
  "wardCode": "string | null — an active, non-virtual ward",
  "diagnosisNote": "string, 0-500 chars"
}
```
`caseRef` / `diagnosisNote` must not contain a 13-digit number (national
ID, dashes/spaces ignored) → 400, so no identifiers are stored.
201 `{ "request": ReferBackRequest }` (status `waiting`).

### `PATCH /api/refer/{id}` (roles `staff`, `partner`)
Body `{ "status": ReferStatus, "wardCode"?: string | null }`
- allowed: `waiting → accepted`, `accepted → admitted`, `waiting|accepted → cancelled`
- `wardCode` may be sent only with `accepted` (the ward that takes the
  patient; must be an active, non-virtual ward)
- `partner` may only send `cancelled`, and only for requests it created (403)

200 `{ "request": ReferBackRequest }`; 404 `NOT_FOUND`; 409 `INVALID_TRANSITION`.

## API สำหรับส่วนกลาง

API แบบเครื่องต่อเครื่องสำหรับส่งข้อมูลเตียงให้ส่วนกลาง / เขตสุขภาพ ข้อมูลทั้งหมดอ่านจาก
PostgreSQL ของเราเอง (`bkh_wait`) ซึ่ง sync worker คัดลอกจาก HOSxP ทุก 5 นาที —
API นี้ **ไม่เชื่อมต่อ HOSxP** และส่งเฉพาะค่าสรุประดับหอผู้ป่วย / แผนก
(hospcode 11252) ไม่มีข้อมูลระบุตัวผู้ป่วย (ชื่อ, HN, AN, CID, เลขเตียง)

### การยืนยันตัวตน

- ทุกคำขอต้องส่ง header `Authorization: Bearer <key>`
- ผู้ดูแลระบบออก key ด้วย `node scripts/make-api-key.mjs <ชื่อผู้ใช้ API>` สคริปต์จะพิมพ์
  key (แสดงครั้งเดียว ส่งให้ส่วนกลางผ่านช่องทางที่ปลอดภัย) และรายการ `ชื่อ:sha256hex`
  ให้นำไปต่อท้าย `WAIT_API_KEYS` ใน `.env` ของเซิร์ฟเวอร์ (คั่นด้วย `,`) แล้ว
  `pm2 restart bkh-wait --update-env` — เซิร์ฟเวอร์เก็บเฉพาะค่า hash ยกเลิก key ได้โดยลบรายการนั้นออก
- เปรียบเทียบ key แบบ constant-time
- จำกัด 60 ครั้ง/นาที ต่อ key (เกินได้ 429 `RATE_LIMITED` พร้อม `Retry-After`)
  และ key ผิด 20 ครั้ง/5 นาที ต่อ IP จะถูกปฏิเสธชั่วคราว
- ทุกคำขอที่ยืนยันตัวตนผ่านจะถูกบันทึกใน `wait.audit_log`
  (`actor = api:<ชื่อ key>`, endpoint, ช่วงวันที่, HTTP status)
- CORS ปิดเป็นค่าเริ่มต้น (ไม่ส่ง header `Access-Control-*`) ถ้าจำเป็นต้องเรียกจาก
  เบราว์เซอร์ ให้ใส่ origin ที่อนุญาตใน `WAIT_API_CORS_ORIGINS`
- ไม่ได้ตั้ง `WAIT_API_KEYS` → 503 `API_NOT_CONFIGURED`; key ผิด/ไม่มี → 401 `UNAUTHENTICATED`
- ทุกคำตอบเป็น `Cache-Control: private, no-store` เวลาเป็น ISO 8601 (UTC) ส่วนวันที่
  (`date`, `from`, `to`) เป็นวันตามเวลาประเทศไทย (Asia/Bangkok)

### `GET /api/v1/beds/current`

สถานะเตียงปัจจุบัน (ผล sync ล่าสุด) — หอผู้ป่วยเดียวกับหน้า board
(ไม่รวมหอเสมือน เช่น 17 Home Ward และหอที่ซ่อน)

```bash
curl -s https://10.10.10.159:84/api/v1/beds/current \
  -H "Authorization: Bearer $BKH_WAIT_API_KEY"
```

```json
{
  "hospcode": "11252",
  "asOf": "2026-11-26T03:00:12.345Z",
  "stale": false,
  "totals": { "beds": 120, "bedsInUse": 50, "available": 70, "occupancyPct": 41.7, "patients": 52 },
  "departments": [
    {
      "departmentCode": "med", "departmentName": "อายุรกรรม", "wardCodes": ["01", "02"],
      "beds": 80, "bedsInUse": 40, "available": 40, "occupancyPct": 50, "patients": 41
    }
  ],
  "wards": [
    {
      "wardCode": "01", "wardName": "หอผู้ป่วยตัวอย่าง", "departmentCode": "med",
      "beds": 40, "bedsInUse": 20, "available": 20, "occupancyPct": 50, "patients": 21,
      "admittedToday": 3, "dischargedToday": 2
    }
  ]
}
```
(ตัวเลขในตัวอย่างเป็นค่าสมมติ)

| field | ความหมาย |
| --- | --- |
| `asOf` | เวลาที่ sync จาก HOSxP สำเร็จครั้งล่าสุด |
| `stale` | `true` เมื่อ `asOf` เก่ากว่า 30 นาที (sync ไม่ทำงาน — ข้อมูลอาจไม่เป็นปัจจุบัน) |
| `beds` | เตียงทั้งหมด (ค่าที่ รพ. กำหนด หรือจำนวนเตียงจริงใน HOSxP) |
| `bedsInUse` | เตียงที่มีผู้ป่วยนอน |
| `available` | เตียงว่าง = `max(beds - bedsInUse, 0)` |
| `occupancyPct` | `(beds - available) / beds * 100` ทศนิยม 1 ตำแหน่ง |
| `patients` | ผู้ป่วยในที่ยังไม่จำหน่าย (อาจมากกว่า `bedsInUse` เมื่อมีผู้ป่วยยังไม่ได้เตียง) |
| `admittedToday` / `dischargedToday` | รับใหม่ / จำหน่าย วันนี้ |

ข้อผิดพลาด: 503 `SYNC_NOT_READY` (ยังไม่เคย sync สำเร็จ), 503 `WAIT_DB_NOT_CONFIGURED`

### `GET /api/v1/census?from=YYYY-MM-DD&to=YYYY-MM-DD`

สถิติเตียงรายวัน รายหอผู้ป่วย (`wait.daily_census`) ช่วงวันที่รวมไม่เกิน **92 วัน**
(`from` ≤ `to`, นับรวมทั้งสองวัน) ผิดรูปแบบ → 400 `VALIDATION`

```bash
curl -s "https://10.10.10.159:84/api/v1/census?from=2026-11-01&to=2026-11-30" \
  -H "Authorization: Bearer $BKH_WAIT_API_KEY"
```

```json
{
  "hospcode": "11252",
  "from": "2026-11-01",
  "to": "2026-11-30",
  "generatedAt": "2026-11-26T03:05:00.000Z",
  "lastSyncAt": "2026-11-26T03:00:12.345Z",
  "stale": false,
  "days": [
    {
      "date": "2026-11-25", "finalized": true, "wards": 7,
      "beds": 120, "bedsInUse": 48, "available": 72, "occupancyPct": 40,
      "admitted": 20, "discharged": 22, "patientDays": 47
    }
  ],
  "rows": [
    {
      "date": "2026-11-25",
      "wardCode": "01", "wardName": "หอผู้ป่วยตัวอย่าง",
      "departmentCode": "med", "departmentName": "อายุรกรรม",
      "beds": 40, "bedsInUse": 19, "available": 21, "occupancyPct": 47.5,
      "peakBedsInUse": 23,
      "admitted": 8, "discharged": 9, "patientDays": 18,
      "finalized": true,
      "updatedAt": "2026-11-25T17:00:09.000Z"
    }
  ]
}
```
(ตัวเลขในตัวอย่างเป็นค่าสมมติ)

`rows` = หนึ่งแถวต่อ (วัน, หอผู้ป่วย) เรียงตามวันที่และลำดับหอ (`DailyCensus` ใน
`src/lib/beds/types.ts`); `days` = ผลรวมทั้งโรงพยาบาลของแต่ละวัน
(`finalized` = ทุกหอของวันนั้นปิดยอดแล้ว) วันที่ไม่มีข้อมูล (sync ยังไม่ทำงานในวันนั้น)
จะไม่มีแถว

| field | ความหมาย |
| --- | --- |
| `beds` | เตียงทั้งหมด ณ sync ล่าสุดของวันนั้น |
| `bedsInUse` | เตียงที่มีผู้ป่วยนอน ณ sync ล่าสุดของวันนั้น (วันที่ปิดแล้ว = sync สุดท้ายก่อนเที่ยงคืน) |
| `available`, `occupancyPct` | คำนวณจาก `beds` และ `bedsInUse` เช่นเดียวกับ beds/current |
| `peakBedsInUse` | เตียงที่มีผู้ป่วยนอนสูงสุดในบรรดาการ sync ของวันนั้น |
| `admitted` | รับใหม่ในวันนั้น (`ipt.regdate`) |
| `discharged` | จำหน่ายในวันนั้น (`ipt.dchdate`) |
| `patientDays` | วันนอน = จำนวนผู้ป่วยที่ยังนอนอยู่ ณ เที่ยงคืนสิ้นวัน (midnight census) |
| `finalized` | `false` = วันนี้ (ตัวเลขยังเปลี่ยนได้, `patientDays` = ผู้ป่วยที่นอนอยู่ขณะนี้) · `true` = ปิดยอดแล้วโดย sync แรกหลังเที่ยงคืน ซึ่งคำนวณ `admitted`/`discharged`/`patientDays` ใหม่ทั้งวันจาก HOSxP และจะไม่เปลี่ยนอีก |
| `wardName`, `departmentCode`, `departmentName` | ชื่อหอ / แผนก ณ วันนั้น |

ข้อควรทราบ: ผู้ป่วยที่ย้ายหอจะถูกนับในหอปัจจุบัน/หอที่จำหน่าย (HOSxP `ipt.ward`)

## OPD: waiting to see a doctor (การรอคอยการพบแพทย์แต่ละแผนก)

Types: `src/lib/opd/types.ts` (`OpdBoard`, `ClinicWait`, `OpdHourPoint`,
`OpdDaily`). Source: PostgreSQL only (`wait.opd_*`), written by the OPD
sync worker `scripts/sync-opd.mjs` (cron every 5 min, 06:00–20:55
Asia/Bangkok). The web app never queries HOSxP. Aggregates only — no HN,
VN, names, queue numbers or doctor codes are stored or sent — except the
restricted waiter list (`wait.opd_waiter`, below "OPD waiters"), which
only logged-in staff can read, audited, through its own endpoint. The
figures by origin department (below "OPD origins") are aggregates that
only logged-in staff can read.

### Definitions (HOSxP, `scripts/lib/hosxp-opd.mjs`)

| term | definition |
| --- | --- |
| visit | `ovst` row of the day (`vstdate`), registration time = `vstdate + vsttime`. Visits registered at the ER (`main_dep = '011'`) are left out of the per-clinic board (ER has its own triage, not an OPD queue); they are counted in the visit flow below. **Off-site visits** (next row) are in no figure except the flow bucket `offsite`, and for staff the `offsite` count of "OPD origins". Cancelled visits are deleted from `ovst` by HOSxP, so they never appear. |
| off-site visit | `ovst.at_hospital = 'N'`: served outside the hospital. NULL and any other value = in the hospital (`n` too). Off-site visits are in no waiting, seen, visits, hourly, segment or step figure and not in the waiter list; their exams add no clinic, route or active doctor. A visit that was not marked cannot be told apart and is never guessed from its times, so staff should mark it when they open the visit. The worker uses the mark as it is at each read: see [`opd-history.md`](opd-history.md) "ผู้รับบริการนอกสถานที่" for changes after a day is finalized |
| doctor exam start | the earliest `ovst_service_time.service_begin_datetime` with `ovst_service_time_type_code = 'OPD-DOCTOR'` of the visit, at a **clinic** (below). `OPD-NEW-VISIT` = registration (≈ `vsttime`), `OPD-SCREEN` = screening / vital signs (ซักประวัติ), `OPD-DOCTOR` = the doctor-room screen was opened. |
| clinic (`clinicCode`) | a `kskdepartment.depcode` where doctor exams happen: any depcode with `OPD-DOCTOR` rows in the last 28 days, **minus** non-doctor points: `010` IPD, `011` ER, `027` physiotherapy, `020`/`061`/`062` screening points, `006` X-ray, `007` lab, `013` pharmacy, `014` cashier, `023` medical records, `060` insurance, `999` home. Name = `kskdepartment.department` without the leading `NNN-`. Staff can rename / hide / order clinics, or merge one into another (`merge_into`, counted by the worker), in `wait.opd_clinic_config` (SQL only; see "Hidden and merged clinics"). |
| clinic of a seen visit | the depcode of its doctor exam start |
| clinic of a not-yet-seen visit | live: `cur_dep` when it is a *queue clinic* (a clinic some route points to); else the **route** of `cur_dep`, else the route of `main_dep`. Closed day: the route of `main_dep`. Route of a department = the clinic where most of its visits saw a doctor over the last 28 days, used only when it had ≥ 5 visits and ≥ 50 % of them saw a doctor (e.g. `061` general screening → `001`, `062` NCD screening → `047`, `020` psych screening → `064`, `032` → `030`). Departments whose visits mostly never see a doctor (lab-only `007`, dental `008`, eye `018`, …) have no route, so those visits are not "waiting for a doctor". |
| wait (seen) | doctor exam start − registration, minutes (negative → 0). Waits over 720 min (doctor screen opened on a later day) are left out of the averages. |
| waiting now (`waitingNow`) | visit of today with a clinic, no doctor exam start yet, not admitted (`ovst.an` empty), `cur_dep` not pharmacy `013` / cashier `014` / home `999` / IPD `010` / ER `011`, and registered at most **480 min** ago (older ones are treated as stale — the patient left or the doctor never opened the screen). |
| `waitingForDoctor` | of those: already screened (`OPD-SCREEN` row) or `cur_dep` is the clinic itself — waiting in front of the doctor room. |
| `labWaiting` (db/018) | of `waitingForDoctor`: the visits waiting for a lab result (รอผลแลป) — at least one `lab_head` row of the visit with `item_count > 0`, `confirm_report <> 'Y'` and not rejected (`lab_perform_status_id <> 3`). Orders without items are the empty "master" orders that HOSxP links its split orders to; they are never confirmed and do not count. **Since db/020 in-house orders only:** orders of the forms "08 - EXTERNAL LAB" and "LAB รายงานผลเอง" (`lab_form_id` 3 and 22) no longer count, so the value can be lower than before for the same visits. `null` when the last sync was made by code from before db/018. `totals.labWaiting` = the sum, `null` when any clinic's is `null`. Definition: `scripts/lib/hosxp-opd.mjs` "Lab pending". |
| `labDetail` (db/020) | split of `labWaiting`: `{ notReceived, inLab, avgSinceOrderMinutes, longestSinceOrderMinutes }`. `notReceived` = no specimen of the visit's pending orders received yet (ยังไม่ได้รับสิ่งส่งตรวจ), `inLab` = at least one received, report not confirmed (แลปกำลังทำ); `notReceived + inLab = labWaiting`. The minutes are now − the earliest pending order time (from registration when the order is earlier), whole minutes, over the visits with an order time; `null` when none has one. `null` when the last sync was made by code from before db/020 (or `labWaiting` is `null`). `totals.labDetail`: over all clinics (mean over all their visits, not of the clinic means), `null` when any clinic's is `null`. Counts and minutes only, no visit. |
| `longestWaitMinutes` | longest registration → now among `waitingNow` (0 when none) |
| `seenToday`, `avg/median/p90WaitMinutes` | visits whose doctor exam start is today, at this clinic; wait stats over those (null when none) |
| `seenLastHour` | doctor exam starts in the last 60 min |
| `doctorsActive` | distinct `ovst_service_time.doctor` with an `OPD-DOCTOR` row at this clinic in the last 60 min |
| `estimatedWaitMinutes` | rough wait of a patient arriving now: `ceil(waitingNow × 60 / seenLastHour)` = time to clear the current queue at the last hour's pace (all doctors of the clinic together), capped at 480. `null` when `seenLastHour = 0` (no doctor working right now — unknown). `0` when nobody waits and doctors are working. |

Typical values (verified on HOSxP 2026-10-29 … 2026-11-25): general OPD `001`
mean 140 min, NCD `047` mean 236 min (patients register from 06:00 for
fasting labs, doctors start about 09:00), PCU `030` mean 62 min — see the
report of the feature branch for the per-day numbers.

The registration-based fields above (`avg/median/p90WaitMinutes`,
`longestWaitMinutes`, `estimatedWaitMinutes`, `hourly[].avgWaitMinutes`)
are kept unchanged for API compatibility. The board UI uses the wait
segments below.

### Wait segments (db/009) — the way auditors measure waits

| term | definition |
| --- | --- |
| screen time | the **latest** `ovst_service_time` `OPD-SCREEN` `service_begin_datetime` at or before the doctor exam start (not seen yet: the latest one). `opdscreen.begintime/endtime/outtime` are empty in every row and `update_datetime` is the last edit, so they are not used. Screening takes a median 3 min (begin → end). These segments do not use the end; see "Service steps". |
| doctor exam end | `service_end_datetime` of the same first `OPD-DOCTOR` row (median 1–4 min after the start; missing → start) |
| medicine handed over | the earliest `rx_dispenser_detail.rx_dispenser_datetime` with `rx_dispenser_type_id = 4` "ผู้จ่ายยา" (depcode `013`). Types 1 ผู้บันทึกรายการใบสั่งยา / 2 ผู้จัดยา / 3 ผู้ตรวจสอบยา are earlier pharmacy steps. The visit is mostly sent home in the same minute. `rx_operator.pay/call_time`, `ovst_rx_queue`, `rx_queue_dispense*`, `ovst_queue_server_*`, `opitemrece_pay` are empty in this HOSxP. |
| `screenToDoctor` | doctor exam start − screen time, over `seenToday` visits that have a screen time |
| `doctorToRx` | medicine handed over − doctor exam end, over seen visits with at least one drug item (`opitemrece` JOIN `drugitems`) that got their drugs. During the day only those who already got their drugs count. |
| excluded | a value < 0 or > 480 min is left out of the statistics and counted in `excluded` (e.g. drugs handed over the next day) |
| `WaitSegment` | `{ avgMinutes, medianMinutes, p90Minutes, n, excluded, base }`; `base` = `seenToday` (screen) or seen visits with a drug item (rx); fill rate = `(n + excluded) / base` |
| `longestScreenWaitMinutes` | longest now − screen time among `waitingNow` visits that were screened (≤ 480 min); `null` when none |
| `longestScreenWaitLab` (db/018) | a visit with that longest wait waits for a lab result (`labWaiting` rule; on a tie: any of them); `null` when `longestScreenWaitMinutes` is `null` or not known. `totals.longestScreenWaitLab`: of the clinic(s) with the overall longest wait |
| `estimatedDoctorWaitMinutes` | `ceil(waitingForDoctor × 60 / seenLastHour)`, capped at 480: rough wait in front of the doctor room after screening; `null` when `seenLastHour = 0` |
| `hourly[].avgScreenWaitMinutes` | mean `screenToDoctor` of those seen in that hour |

Fill rates (2026-11-20 … 2026-11-26): screen time for 99–100 % of seen
visits at `001` / `047`; none at PCU `032` / `034` and few at `030` (those
units do not record `OPD-SCREEN`). Drug handover for 63–93 % of seen
visits with a drug item. Hospital medians: screening → doctor 54–82 min
(registration → doctor 94–158 min); doctor → medicine 62–111 min.

### Service steps (db/011) — `/opd/history` page only

The hospital's six-line form: five steps that add up to the total. They
are stored per clinic and day in `wait.opd_daily` as a visit count and
sums of whole seconds. **No public or central API returns them** (staff can
read them by origin, see "OPD origins"): the output of these APIs, including `/api/v1/opd/current` and
`/api/v1/opd/daily`, is unchanged.

| step | from → to |
| --- | --- |
| `waitScreen` | registration → screen time (above) |
| `screen` | screen time → `service_end_datetime` of that **same** `OPD-SCREEN` row (several rows with that begin: the highest `ovst_service_time_id`) |
| `waitDoctor` | that end → doctor exam start |
| `doctor` | doctor exam start → end of the same first `OPD-DOCTOR` row (**no** fallback when the end is missing) |
| `waitRx` | doctor exam end → medicine handed over (a drug item in `opitemrece` is not required) |
| total | registration → medicine handed over |

Only non-ER visits seen at a clinic, with all six times in order (equal is
allowed) and every step ≤ 480 min before rounding, are used. The total has
no limit of its own. All steps use the same visits, so they do not match
the averages of the wait segments above. An earlier version of this page
said that the screening end "is often re-saved after the doctor". In
November 2026 this did not hold for the row used here: its end was after
the doctor exam start in only 7 of 6496 visits. Other `OPD-SCREEN` rows
and other months were not checked. Rounding, suppression and caveats
(about half of the visits seen are used; `waitRx` includes later doctor
records): [`opd-history.md`](opd-history.md).

The per-clinic groups (db/021, `wait.opd_daily_clinic_group`: clinic x
appointment or not x lab / X-ray / special exam x morning or afternoon) are
used only by the filters of the service steps on `/opd/history` and in its
Excel file. **No API returns them**; no API output changed. The
hospital-wide groups of db/019 (`wait.opd_daily_group`) are still written
but no page reads them since db/021.

The lab and X-ray turnaround (db/020, `wait.opd_daily_lab`: morning or
afternoon x appointment) is likewise shown only on `/opd/history`
("เวลาแลป") and in its Excel file; no API returns it.

### Visit flow (`OpdBoard.flow`, `wait.opd_flow`, db/008)

Starts from the TOTAL: `flow.total` = `COUNT(*) FROM ovst WHERE vstdate = date`
(every visit of the day, ER and off-site included; the same number as bkh-kpi
"visit ผู้ป่วยนอก"). Each visit is put in exactly ONE bucket by where it is
now (`ovst.cur_dep` + the board's waiting rules), so
`sum(flow.buckets[].count) === flow.total` always. First match wins:

| order | key | label | rule |
| --- | --- | --- | --- |
| 1 | `admit` | Admit | `ovst.an` set, or `cur_dep = '010'` (IPD) |
| 2 | `er` | ห้องฉุกเฉิน (ER) | `main_dep = '011'` or `cur_dep = '011'` |
| 3 | `offsite` | นอกสถานที่ | off-site visit (`at_hospital = 'N'`, db/013), whatever its `cur_dep` or exam. Hospital total only |
| 4 | `done` | กลับบ้านแล้ว | `cur_dep = '999'` |
| 5 | `pharmacy` | ห้องยา / การเงิน | `cur_dep` `013` pharmacy / `014` cashier. Patients who already got their drugs (`rx_dispenser_detail` type 4, see wait segments) stay here until sent home (≈ 30–50 visits at the end of a day); the bucket rule is unchanged. |
| 6 | `screening` | รอซักประวัติ/คัดกรอง | the board's `waitingNow − waitingForDoctor` (not seen, ≤ 480 min, not screened, not at the clinic room) |
| 6 | `doctor` | รอพบแพทย์ | the board's `waitingForDoctor` (also those at lab / X-ray before the doctor) |
| 7 | `lab` | ห้อง Lab / X-ray | `cur_dep` `007` / `006` (mostly lab-only visits, `main_dep = '007'`) |
| 8 | `services` | ทันตกรรม / ตา / กายภาพ / คลินิกอื่น | `cur_dep` not an OPD point (dental, eye `018`, physio, Thai medicine, clinics without a doctor queue) |
| 9 | `after_doctor` | พบแพทย์แล้ว รอขั้นตอนต่อ | doctor exam recorded, `cur_dep` still at an OPD point |
| 10 | `other` | อื่นๆ / ค้างในระบบ | the rest: not seen at an OPD point but stale (> 480 min) or unrouted; empty `cur_dep` |

OPD point = a queue clinic (route target), a route source department
(screening points `061`/`062`/`020`, PCU `030`/`032` …) or registration
`023`/`060`. `buckets` come in display order (`src/lib/opd/flow.ts`).
Today's rows are replaced every OPD sync; earlier days keep their last
snapshot. Verified 2026-11-24 … 2026-11-27: sum = `COUNT(*)` every day;
`screening + doctor` = board `waitingNow`. `flow` is `null` until the
first sync with db/008 ran for `date`.

### `GET /api/opd/board` (public)

200 `OpdBoard`. `Cache-Control: public, max-age=30, stale-while-revalidate=60`;
memoised 10 s per process. All minute values are whole minutes (rounded).

```json
{
  "asOf": "2026-11-26T04:20:05.000Z",
  "stale": false,
  "date": "2026-11-26",
  "flow": {
    "total": 605, "asOf": "2026-11-26T04:20:05.000Z",
    "buckets": [ { "key": "screening", "label": "รอซักประวัติ/คัดกรอง", "count": 11 }, "… 11 buckets" ]
  },
  "clinics": [
    {
      "clinicCode": "001", "clinicName": "ห้องตรวจโรคทั่วไป",
      "waitingNow": 18, "waitingForDoctor": 9, "labWaiting": 3, "longestWaitMinutes": 175,
      "seenToday": 76, "avgWaitMinutes": 121, "medianWaitMinutes": 110, "p90WaitMinutes": 190,
      "doctorsActive": 2, "seenLastHour": 14, "estimatedWaitMinutes": 78,
      "screenToDoctor": { "avgMinutes": 46, "medianMinutes": 35, "p90Minutes": 85, "n": 74, "excluded": 0, "base": 76 },
      "doctorToRx": { "avgMinutes": 60, "medianMinutes": 48, "p90Minutes": 114, "n": 33, "excluded": 0, "base": 62 },
      "longestScreenWaitMinutes": 96, "longestScreenWaitLab": true, "estimatedDoctorWaitMinutes": 39
    }
  ],
  "hourly": [ { "hour": 8, "arrived": 120, "seen": 0, "avgWaitMinutes": null, "avgScreenWaitMinutes": null } ],
  "totals": {
    "waitingNow": 60, "waitingForDoctor": 31, "labWaiting": 8, "seenToday": 290,
    "avgWaitMinutes": 130, "medianWaitMinutes": 115, "p90WaitMinutes": 220, "longestWaitMinutes": 290,
    "screenToDoctor": { "…": "WaitSegment" }, "doctorToRx": { "…": "WaitSegment" },
    "longestScreenWaitMinutes": 150, "longestScreenWaitLab": false
  }
}
```
(example numbers are made up)

- `asOf`: finish time of the last successful OPD sync (ISO, UTC); `date`:
  the HOSxP day it describes (before the first run of the day this is
  yesterday — the UI should show it).
- `stale`: `true` when, between 06:15 and 20:30 Asia/Bangkok, the last OPD
  sync is older than 15 minutes, or at any time when it is older than 16 h.
- `clinics`: every visible clinic active in the last 28 days (zeros
  allowed), ordered by `opd_clinic_config.sort_order`, then by today's
  visits (most first), then code.
- `clinicName` (here and in every other API) is the stored name: the
  clinic's `display_name`, else the full HOSxP name, including notes for
  the registration staff in brackets such as "(รอพบแพทย์ ห้ามนัด)". The web
  pages leave those notes out for display only
  (`src/lib/opd/clinic-name.ts`; two clinics that would then share a name
  keep their full names); the APIs are not changed.
- `hourly`: hours 0–23 of `date` (all 24, zeros allowed), over visible
  clinics: `arrived` = registrations in that hour (visits with a clinic),
  `seen` = doctor exam starts in that hour, `avgWaitMinutes` = mean wait of
  those seen in that hour.
- `totals`: over visible clinics; `median` over all their seen visits
  (not a median of medians).
- 503 `SYNC_NOT_READY` before the first successful OPD sync,
  503 `WAIT_DB_NOT_CONFIGURED` without PostgreSQL.

### Hidden and merged clinics

- `opd_clinic_config.visible = false` (hidden) or `merge_into` set
  (merged, db/014): the clinic is in no clinic list, `hourly`, `totals`,
  waiter list (404), `/opd/history` (also not as `?clinic=`, which is then
  ignored), its Excel file, `/api/v1/opd/current`, `/api/v1/opd/daily`, or
  the staff figures by origin. One rule for all of them:
  `src/lib/opd/shown.ts`.
- A merged clinic's visits are counted by the OPD worker and the backfill
  inside the target clinic (`merge_into`): doctor exam clinic, current
  department, routes, waiting, hourly, segments, steps, origins (the origin
  itself, `main_dep`, is not changed) and waiter rows; `doctorsActive` is
  the sum of both clinics' counts (a doctor who worked in both counts
  twice). Only data counted after the rule was set: rows of the merged
  clinic itself (stored before the rule or by an older worker) are never
  shown and never added to the target when read. Rules whose target is not
  a HOSxP department, is a non-doctor point or is itself merged are
  ignored by the worker (log `MERGE_RULES_IGNORED`).
- The visit flow (`flow`) is the hospital total of all visits, hidden
  clinics included, so its buckets still add up to the day's `ovst` count.
  As a result `screening + doctor − totals.waitingNow` is the number waiting
  now in all hidden clinics together, and `doctor − totals.waitingForDoctor`
  those of them waiting for the doctor. No code, name or per-clinic split
  is derivable, and only for today.

### OPD waiters (staff only, HN): `GET /api/opd/waiters?clinic=001`

Who is waiting in one clinic right now — for the /opd clinic table: a
staff member clicks a clinic's "ยังไม่พบแพทย์ / รอซักประวัติ / รอพบแพทย์ / รอผลแลป"
count or "รอนานสุดขณะนี้" and finds the people who waited too long.
Types: `src/lib/opd/waiter-types.ts` (`ClinicWaiters`, `OpdWaiter`).

200
```json
{
  "clinicCode": "001",
  "clinicName": "ห้องตรวจโรคทั่วไป",
  "asOf": "2026-11-27T06:55:04.120Z",
  "waiters": [
    { "hn": "<HN>", "queueNo": 112, "stage": "doctor", "stale": false,
      "registeredAt": "2026-11-27T01:35:00.000Z", "screenedAt": "2026-11-27T01:50:00.000Z",
      "minutesSinceRegistration": 380, "minutesSinceScreening": 305,
      "curDep": "061", "curDepName": "จุดซักประวัติตรวจโรคทั่วไป",
      "labPending": true, "labPendingSince": "2026-11-27T01:15:00.000Z",
      "labReceivedAt": "2026-11-27T01:40:00.000Z", "xrayOrdered": false }
  ]
}
```
- Rows with `stale: false` are exactly the visits the board counts for the
  clinic: their number = `waitingNow`, those with `stage: "doctor"` =
  `waitingForDoctor`, those with `stage: "doctor"` and `labPending` =
  `labWaiting`, the largest `minutesSinceScreening` =
  `longestScreenWaitMinutes` (same worker run, same rules: `listWaiters`
  in `scripts/lib/hosxp-opd.mjs`, checked by the worker's `--dry-run`).
- `stale: true`: registered more than 8 h ago, not seen, not sent home /
  to pharmacy / admitted — not in the board counts; mostly visits left at a
  screening point without being closed.
- `queueNo` = HOSxP `ovst.oqueue`. `labPending` = waiting for a lab result,
  the rule of the board's `labWaiting` (db/018; before it: any lab order
  without a confirmed report, empty master orders included).
  `labPendingSince` (db/018) = the earliest order time
  (`order_date` + `order_time`) of the pending orders; `null` when none is
  pending, the time is missing, or the row was written by older code.
  `labReceivedAt` (db/020) = the earliest receive time of the pending
  orders' specimens; `null` when none is received yet ("ยังไม่ได้รับ"),
  when not pending, or when the row was written by code from before db/020.
  Since db/020 `labPending` counts in-house orders only (see `labWaiting`). `xrayOrdered` = an X-ray request (not
  cancelled); HOSxP here does not record when the film was taken.
- Minutes are as of `asOf` (the OPD sync, every 5 min). Order: non-stale
  first, longest wait (since screening, else since registration) first.
- Only rows of today (Asia/Bangkok) are returned.

| status | when |
| ------ | ---- |
| 401 `UNAUTHENTICATED` | no / expired session |
| 403 `FORBIDDEN` | role `partner`, or a cross-site request |
| 400 `VALIDATION` | `clinic` missing or not 1–3 letters/digits |
| 404 `NOT_FOUND` | clinic not on the board (unknown or hidden) — no audit row |
| 429 `RATE_LIMITED` | more than 30 calls per minute for this user; `Retry-After` |
| 503 | `SYNC_NOT_READY` / `WAIT_DB_NOT_CONFIGURED` |

Privacy rules (same as "Bed occupants"):
- Stored in `wait.opd_waiter` (db/010), written only by the OPD worker
  (role `bkh_wait_sync`: INSERT / DELETE, no SELECT), replaced every run.
  HN, queue number, times, stage, current department, lab / X-ray flags —
  no VN, names, CID, address or phone.
- The web app role cannot read the table; it calls
  `wait.opd_waiters_for_clinic(clinic, actor)` (`SECURITY DEFINER`), which
  returns the rows and appends one `wait.audit_log` row (`action` =
  `opd_waiter.view`, `entity` = `opd_clinic`, `entity_id` = clinic,
  `detail.rows`) in the same statement. Review:
  `SELECT at, actor, entity_id, detail FROM wait.audit_log WHERE action = 'opd_waiter.view' ORDER BY at DESC;`
- `Cache-Control: private, no-store`, `Vary: Cookie`; never memoised. The
  UI fetches it each time the panel opens and keeps it in component state
  only (no URL, storage, labels or tooltips). Never in `/api/opd/board`
  or `/api/v1/*`.
- The worker's `--dry-run` prints waiter COUNTS per clinic next to the
  board numbers (`waiters.allMatch`), never an HN or VN.

### OPD origins (staff only, aggregates): `GET /api/opd/origins`

Each exam room split by **origin department** (`ovst.main_dep`, e.g.
premium clinic `053`), today. Types: `src/lib/opd/origin-types.ts`
(`LiveOrigins`). No parameters. A room has many origins and an origin has
many rooms.

200
```json
{
  "asOf": "2026-12-01T06:55:04.120Z",
  "origins": [
    { "clinicCode": "001", "clinicName": "…", "originCode": "053", "originName": "คลินิกพรีเมี่ยม",
      "waitingScreen": { "count": 8, "over180": 5, "longestMinutes": 410 },
      "waitingDoctor": { "count": 3, "over180": 0, "longestMinutes": 95 },
      "seen": 12,
      "regToScreen": { "avgMinutes": 31, "n": 12 },
      "screenToDoctor": { "avgMinutes": 46, "n": 11 },
      "leftWithoutDoctor": 4,
      "offsite": 6 }
  ]
}
```
(example numbers are made up)

| field | definition (details: `scripts/lib/hosxp-opd.mjs` "Origins") |
| --- | --- |
| `asOf` | finish time of the latest successful OPD sync. `null` (and no rows) unless **that** sync wrote origin rows for today (Asia/Bangkok): before the first sync or the first visit of the day, or after a rollback of the worker |
| `clinicCode`, `clinicName` | the board's clinics (not hidden, not merged), in board order; inside a room the origins with the most visits (the board's visits of today) come first. Origins whose counts are all 0 (e.g. only stale visits) are left out. `clinicName` = the board's name (`display_name`, else the HOSxP name) |
| `originCode`, `originName` | `main_dep` **when the worker read it**: whether HOSxP changes it during or after a visit is unconfirmed, so a later sync can show another origin. Both are `""` when `main_dep` is empty or not 1–3 letters / digits. Other codes stay as they are (e.g. a malformed `05`); without a `kskdepartment` name the name is `แผนก <code>` |
| `waitingScreen` | not screened and not at the room: minutes since **registration**. A visit opened long before the patient came also looks long |
| `waitingDoctor` | the board's `waitingForDoctor`: minutes since the latest screening begin (in the future = 0). Since registration when there is no screening time, or when it is more than 480 min ago (it is then before the registration, so not a screening of this visit) |
| `over180`, `longestMinutes` | whole minutes, rounded first: 180 is not over, 181 is. Both stages use the board's limit: 480 min after registration still waits, 481 is stale and in **neither** stage. `longestMinutes` is 0–480, `null` when nobody waits |
| `seen` | the board's `seenToday` |
| `regToScreen` | registration → screening begin of the seen visits; rounded minutes < 0 or > 480 and visits without a screening time are left out of both `avgMinutes` and `n` |
| `screenToDoctor` | the board's `screenToDoctor` (same limits) |
| `leftWithoutDoctor` | non-ER visits of today that are not seen, not admitted and have `cur_dep` `013` / `014` / `999`, at the route of `main_dep` (no route = not counted). Not limited to 480 min. Not necessarily a problem: the exam record may be missing, or the service may not need one |
| `offsite` | today's off-site visits, at the route of `main_dep` (no route = not counted), without ER or admitted visits: the visits of the flow bucket `offsite` that have a route. They are in **no** other figure of the row. An origin that has only these is returned too |

Over all origins of a room in the same sync: `waitingScreen.count` =
`waitingNow − waitingForDoctor`, `waitingDoctor.count` =
`waitingForDoctor`, `seen` = `seenToday`. The worker's `--dry-run` checks
this (`origins.check`: `OK` / `MISMATCH`, and hospital totals only). The
public board is cached for a short time, so compare results with the same
`asOf`.

### OPD origins of a period: `GET /api/opd/history/origins`

The service steps per room and origin for the period of `/opd/history`
(`HistoryOrigins`). Parameters as on that page: `mode` with `date`,
`from` + `to`, `month` or `y` (none = the month of the latest finalized
day). A repeated parameter is refused if the mode uses it; other parameters
(also `clinic`) are ignored.

200
```json
{
  "status": "ok",
  "period": { "from": "2026-11-01", "to": "2026-11-30", "label": "พฤศจิกายน 2569" },
  "daysWithSteps": 30, "daysWithOrigins": 28,
  "origins": [
    { "clinicCode": "001", "clinicName": "…", "originCode": "053", "originName": "คลินิกพรีเมี่ยม",
      "steps": { "steps": { "waitScreen": 40, "screen": 4, "waitDoctor": 60, "doctor": 3, "waitRx": 50 },
                 "totalMinutes": 157, "n": 21, "base": 48, "suppressed": false } }
  ]
}
```
- A bad period (`"invalid"`) or a database without finalized days
  (`"empty"`) also answers **200**, with `{ "status", "message" }` (Thai,
  safe to show).
- Pooled over the days, rounded like the six-line summary, **never
  suppressed**. Days, names and how the figures compare with the public
  summary: [`opd-history.md`](opd-history.md) "แยกตามแผนกต้นทาง".
- Rooms: the same clinics as `/opd/history` (not hidden, not merged).
  `clinicName` = `display_name`, else the room's stored name on the latest
  day used. `daysWithSteps` / `daysWithOrigins` are counted over these
  rooms only, so rows of a hidden or merged clinic without origins never
  leave a day out.

Both endpoints:

| status | when |
| ------ | ---- |
| 401 `UNAUTHENTICATED` | no / expired session |
| 403 `FORBIDDEN` | role `partner`, or a cross-site request |
| 429 `RATE_LIMITED` | more than 30 calls per minute for this user (counted separately for each endpoint); `Retry-After` |
| 503 | `AUTH_STORE_UNAVAILABLE` / `WAIT_DB_NOT_CONFIGURED` |

Privacy rules:
- Staff only and **not suppressed**: groups can be one visit, and an origin
  can reveal sensitive care (e.g. rehab). So origins must never reach the
  public pages (also not their server-rendered data), `/api/opd/board`,
  `/api/v1/*`, shared caches, logs, URLs or browser storage.
- `Cache-Control: private, no-store`, and `Vary: Cookie` on 200. Results
  are never memoised. The history shares only the limit of 2 computations
  at once with the public page, no results.
- **No audit row:** unlike the HN endpoints they return aggregates only,
  with no identifier and no row per visit, so there is no patient whose
  access could be recorded. The staff session, the same-origin check and
  the rate limit still apply.
- Stored in `wait.opd_state_origin` and `wait.opd_daily_origin` (db/012):
  written only by the worker and the backfill (`bkh_wait_sync`), SELECT
  only for the web app. No HN or VN.

### Central API: `GET /api/v1/opd/current`

Same auth / rate limit / audit as the other `/api/v1` endpoints.

```json
{ "hospcode": "11252", "asOf": "…", "stale": false, "date": "2026-11-26",
  "flow": { …OpdBoard.flow },
  "totals": { …OpdBoard.totals },
  "clinics": [ …ClinicWait ] }
```

**Changed with db/013 (off-site visits):**
- `flow.buckets` has a new key, **`offsite`** ("นอกสถานที่"), between
  `admit` and `other`, so it now has 11 buckets. Their sum is still
  `flow.total`, the `COUNT(*)` of `ovst`. Clients must accept the new
  key, and should accept keys they do not know. It is the hospital total
  only. Off-site visits used to be in other buckets.
- `totals` and `clinics` no longer include off-site visits in any figure
  (waiting, seen, averages, active doctors, estimates). They can be lower
  than before for the same day. The field names did not change.

**Changed with db/020 (lab turnaround):**
- `labWaiting` (clinics and totals) counts in-house lab orders only:
  external orders ("08 - EXTERNAL LAB", "LAB รายงานผลเอง") no longer
  count, so it can be lower than before for the same visits.
- New field `labDetail` in each clinic and in `totals` (see the board
  table above; `null` until the new worker has run). Clients must accept
  fields they do not know.
- The history of the lab turnaround (`wait.opd_daily_lab`, "เวลาแลป" on
  `/opd/history`) is not in any `/api/v1` endpoint.

### Central API: `GET /api/v1/opd/daily?from=YYYY-MM-DD&to=YYYY-MM-DD`

At most 92 days (same validation as `/api/v1/census`).

```json
{
  "hospcode": "11252", "from": "2026-11-01", "to": "2026-11-30",
  "generatedAt": "…", "lastSyncAt": "…", "stale": false,
  "days": [
    { "date": "2026-11-25", "finalized": true, "visits": 520, "seen": 470,
      "avgWaitMinutes": 128, "medianWaitMinutes": 112, "p90WaitMinutes": 240, "within60Pct": 24.3,
      "screenToDoctor": { "avgMinutes": 59.7, "medianMinutes": 70, "p90Minutes": 98, "n": 311, "excluded": 0, "base": 442 },
      "doctorToRx": { "avgMinutes": 121.3, "medianMinutes": 111, "p90Minutes": 275, "n": 257, "excluded": 5, "base": 281 } }
  ],
  "rows": [ …OpdDaily ]
}
```

`rows` (`OpdDaily`, one per date × clinic): `visits` = visits whose clinic
is this one (seen here, or routed here and never seen), `seen` = saw a
doctor here, wait stats over `seen` (waits > 720 min left out),
`within60Pct` = share of `seen` within 60 min of registration (1 decimal).
`days` = whole hospital per day, computed from all visits (median of all
waits, not of the clinic medians). `finalized`: `false` = today (changes
every 5 min) · `true` = recomputed for the whole day from HOSxP by the
first OPD sync of a later day, never changes again (except the segment
columns, which `scripts/sync-opd.mjs --resegment=N` recomputes for days
that are already finalized; `--resteps=N` changes nothing in this API). `screenToDoctor` / `doctorToRx` (`WaitSegment`,
1 decimal) are `null` for days finalized before db/009 and not
recomputed.

**Changed with db/013 (off-site visits):** off-site visits are in no figure
of today, of days finalized by this version or later, or of days that its
backfill writes. Days that were finalized earlier keep their frozen figures
(`visits`, `seen` and the registration → doctor statistics), which may
include a few off-site visits that were seen, and `visits` can also
include some that were not seen. A few screening → doctor values can be
affected too. A later `--resegment` (which
`server-upgrade.sh` runs for the last 30 days) leaves off-site visits out
of the segments of the clinics that still have visits. Periods across the
change are therefore not strictly comparable.
