// Shared contract of the OPD history page (/opd/history), between the data
// layer (src/lib/opd/history.ts, history-range.ts) and the UI
// (src/components/opd/history/*, src/app/opd/history/*). Client-safe.
// Audience: nurses and staff who use it to improve waiting times, so the
// AVERAGE is the headline figure; median and P90 support it.
// Aggregates only: never HN, VN, names, or the minutes arrays of opd_daily.

/** Cells with fewer measured visits than this show no wait statistics. */
export const HISTORY_MIN_N = 5;

/** First day the history page accepts (start of fiscal year 2569). */
export const HISTORY_MIN_DATE = "2025-10-01";

/** day = one day, range = from..to, fy = fiscal year (1 Oct - 30 Sep), year = calendar year. */
export type HistoryMode = "day" | "range" | "month" | "fy" | "year";

/**
 * Validated period. URL parameters (all optional; none = the default):
 *   mode=day&date=YYYY-MM-DD
 *   mode=range&from=YYYY-MM-DD&to=YYYY-MM-DD   (at most 366 days)
 *   mode=month&month=YYYY-MM                   (Gregorian)
 *   mode=fy&y=2569 | mode=year&y=2569          (Buddhist era)
 *   clinic=<clinic code>                       (filters trend, weekdays and hours)
 * Default: the month of the latest finalized day.
 */
export type HistoryPeriod = {
  mode: HistoryMode;
  /** Inclusive "YYYY-MM-DD" (Asia/Bangkok), clamped to [minDate, maxDate]. */
  from: string;
  to: string;
  /** Thai label of the requested period, e.g. "พฤศจิกายน 2569". */
  label: string;
  /** True when the requested period was cut to the available dates. */
  clamped: boolean;
};

/**
 * Statistics over ALL measured visits of the cell (never an average of
 * daily figures), whole minutes. Suppressed on the server: when
 * `suppressed` is true every number except `base` is null. That can also
 * happen with n >= HISTORY_MIN_N (secondary suppression), so never show it
 * as "fewer than 5".
 */
export type HistorySegment = {
  avgMinutes: number | null;
  medianMinutes: number | null;
  p90Minutes: number | null;
  /** Measured visits; null when suppressed. */
  n: number | null;
  /** Negative or > 480 min, left out; null when suppressed. */
  excluded: number | null;
  /** Visits that should have both times (seen, or seen with a drug item), counted only on days with segment data. */
  base: number;
  suppressed: boolean;
};

/**
 * The service steps of one visit, in order (the hospital's own form). They
 * follow each other without gaps, so they add up to the total.
 */
export const SERVICE_STEPS = [
  { key: "waitScreen", label: "ระยะเวลารอซักประวัติ" },
  { key: "screen", label: "ระยะเวลาในการซักประวัติ" },
  { key: "waitDoctor", label: "ระยะเวลาในการรอตรวจ" },
  { key: "doctor", label: "ระยะเวลาในการตรวจ" },
  { key: "waitRx", label: "ระยะเวลารอรับยา" },
] as const;

export const SERVICE_TOTAL_LABEL = "รวมระยะเวลาการให้บริการ";

export type ServiceStepKey = (typeof SERVICE_STEPS)[number]["key"];

/**
 * Average minutes of the service steps. All of them use the SAME visits:
 * those with every time recorded, in order, and no step over 480 min.
 * Whole minutes, rounded on the server so that the steps always add up to
 * totalMinutes exactly. When `suppressed` is true (see HistorySegment) or
 * no visit qualifies, steps and totalMinutes are null.
 */
export type HistorySteps = {
  steps: Record<ServiceStepKey, number> | null;
  totalMinutes: number | null;
  /** Visits used; 0 = none qualifies; null when suppressed. */
  n: number | null;
  /** Visits seen on the days with step data (denominator of n). */
  base: number;
  suppressed: boolean;
};

/**
 * Average total service time (registration -> drugs, as HistorySteps) of
 * the serviceSteps visits WITHOUT a lab order (no lab_head row of the
 * visit), pooled over the days where it was computed (db/017). Whole
 * minutes. Suppressed like serviceSteps, and also when the visits WITH a
 * lab order (base - n) are a small group, or when serviceSteps is
 * suppressed: then totalMinutes, n and base are null.
 */
export type HistoryNoLab = {
  totalMinutes: number | null;
  /** Visits without a lab order; 0 = none; null when suppressed. */
  n: number | null;
  /** serviceSteps visits on the days with no-lab data (denominator of n); null when suppressed. */
  base: number | null;
  suppressed: boolean;
};

export const NO_LAB_TOTAL_LABEL = "รวม (ไม่มีแลป)";

/** Provincial target of the total wait (รอคัดกรอง + รอพบแพทย์ + รอรับยา), minutes. */
export const PROVINCIAL_TARGET_MINUTES = 120;

/**
 * Rows of the provincial table (db/019, grouped like the provincial dashboard
 * datacenter.plkhealth.go.th/opd-wait). "LX" = a lab order with items, a
 * non-cancelled X-ray, or a special examination (opitemrece income 09).
 */
export const PROVINCIAL_ROWS = [
  { key: "appt", label: "นัด" },
  { key: "apptLx", label: "นัด + มี LAB/X-RAY/ตรวจพิเศษ" },
  { key: "walkIn", label: "มาเอง" },
  { key: "walkInLx", label: "มาเอง + มี LAB/X-RAY/ตรวจพิเศษ" },
] as const;

export type ProvincialRowKey = (typeof PROVINCIAL_ROWS)[number]["key"];

/** ทั้งวัน = am + pm (added up when read), เช้า = registered before 12:00, บ่าย = from 12:00. */
export const PROVINCIAL_PERIODS = [
  { key: "all", label: "ทั้งวัน" },
  { key: "am", label: "เช้า" },
  { key: "pm", label: "บ่าย" },
] as const;

export type ProvincialPeriodKey = (typeof PROVINCIAL_PERIODS)[number]["key"];

/**
 * One cell of the provincial table: average minutes over the n visits with
 * all six times (the service-step visits), ONE decimal, weighted by visit
 * (sum of seconds / n). total = waitScreen + waitDoctor + waitRx, rounded
 * once from the seconds (it can differ by 0.1 from the sum of the shown
 * waits). screen / doctor: the two steps NOT in the total. When
 * `suppressed` (rules as HistorySegment) or n = 0, every average is null.
 */
export type ProvincialCell = {
  /** Visits used; null when suppressed. */
  n: number | null;
  /** Visits seen by a doctor in the group (denominator of n), always shown. */
  seen: number;
  waitScreen: number | null;
  waitDoctor: number | null;
  waitRx: number | null;
  total: number | null;
  screen: number | null;
  doctor: number | null;
  suppressed: boolean;
};

export type ProvincialTable = { rows: Record<ProvincialRowKey, ProvincialCell>; total: ProvincialCell };

/**
 * The whole hospital (all clinics, also hidden ones: the groups are not
 * split by clinic), only the days with valid groups (computed with the
 * day's steps). Days with data but without groups are left out of every
 * cell: daysWithGroups of OpdHistory.daysWithData.
 */
export type HistoryProvincial = {
  daysWithGroups: number;
  periods: Record<ProvincialPeriodKey, ProvincialTable>;
};

/**
 * Lab turnaround segments ("เวลาแลป", db/020 opd_daily_lab), per visit with
 * an in-house lab order: earliest order, earliest receipt of a specimen,
 * latest confirmed report (scripts/lib/hosxp-opd.mjs "Lab and X-ray
 * turnaround").
 */
export const LAB_TAT_SEGMENTS = [
  { key: "collect", label: "รอรับสิ่งส่งตรวจ", detail: "สั่งแลป → แลปรับสิ่งส่งตรวจ" },
  { key: "process", label: "แลปดำเนินการ", detail: "รับสิ่งส่งตรวจ → ยืนยันผล" },
  { key: "total", label: "รวม สั่ง→ได้ผล", detail: "สั่งแลป → ยืนยันผลรายการสุดท้าย" },
] as const;

export type LabTatKey = (typeof LAB_TAT_SEGMENTS)[number]["key"];

/** Rows of the "เวลาแลป" table (นัด / มาเอง as in "แบบจังหวัด"); the total row is LabTatTable.total. */
export const LAB_TAT_ROWS = [
  { key: "appt", label: "นัด" },
  { key: "walkIn", label: "มาเอง" },
] as const;

export type LabTatRowKey = (typeof LAB_TAT_ROWS)[number]["key"];

/**
 * One measured segment of a cell: the mean over the n visits with both times
 * (ONE decimal, sum of seconds / n), and the share of them over 60 / 120 min
 * (whole percent). Suppressed like HistorySegment (then every value is
 * null); n = 0: no value.
 */
export type LabTatSegment = {
  avgMinutes: number | null;
  /** Visits measured; null when suppressed. */
  n: number | null;
  /** Negative or over 480 min, left out of n; null when suppressed. */
  dropped: number | null;
  over60Pct: number | null;
  over120Pct: number | null;
  suppressed: boolean;
};

export type LabTatCell = {
  /** Visits with an in-house lab order (not ER, not off-site; seen or not), always shown. */
  labVisits: number;
  collect: LabTatSegment;
  process: LabTatSegment;
  total: LabTatSegment;
  /** Visits with a non-cancelled X-ray request, always shown. */
  xrayVisits: number;
  /** X-ray request -> accepted (HOSxP has no result time). */
  xray: LabTatSegment;
};

export type LabTatTable = { rows: Record<LabTatRowKey, LabTatCell>; total: LabTatCell };

/**
 * The whole hospital, only the days with a valid lab turnaround (computed
 * with the day's steps). Periods as HistoryProvincial (ทั้งวัน = เช้า + บ่าย).
 */
export type HistoryLabTat = {
  daysWithLab: number;
  periods: Record<ProvincialPeriodKey, LabTatTable>;
};

/** Same cell in the previous period; change = current - previous (negative = faster). */
export type HistoryChange = {
  previousAvgMinutes: number | null;
  /** Whole minutes; null when either average is null (missing or suppressed). */
  changeMinutes: number | null;
};

export type HistoryClinic = {
  clinicCode: string;
  clinicName: string;
  /** Visits seen by a doctor. */
  seen: number;
  screenToDoctor: HistorySegment;
  doctorToRx: HistorySegment;
  /** The six-line summary: steps + total. */
  serviceSteps: HistorySteps;
  /** The total of the serviceSteps visits without a lab order. */
  serviceStepsNoLab: HistoryNoLab;
  /** null when OpdHistory.previous is null. */
  screenToDoctorChange: HistoryChange | null;
  doctorToRxChange: HistoryChange | null;
};

/** ISO weekday: 1 = Monday ... 7 = Sunday. Days with data only. */
export type HistoryWeekday = {
  weekday: number;
  /** Days with finalized data on this weekday (for the selected clinic when set). */
  days: number;
  seen: number;
  screenToDoctor: HistorySegment;
  doctorToRx: HistorySegment;
};

/** Screening -> doctor by the hour the doctor exam STARTED (wait.opd_hourly sums). */
export type HistoryHour = {
  hour: number;
  seen: number;
  avgMinutes: number | null;
  n: number | null;
  suppressed: boolean;
};

export type HistoryTrendPoint = {
  /** "YYYY-MM-DD" (granularity day) or "YYYY-MM" (month). */
  key: string;
  seen: number;
  screenToDoctor: HistorySegment;
  doctorToRx: HistorySegment;
};

export type OpdHistory = {
  period: HistoryPeriod;
  /** First / last finalized day available (page limits). */
  minDate: string;
  maxDate: string;
  /** Calendar days in the period, and those with finalized data (clinics may be closed on the others). */
  daysInPeriod: number;
  daysWithData: number;
  /** Days with data but without segment times (finalized before db/009, not recomputed). */
  daysWithoutSegments: number;
  /** Days with data but without step times (finalized before db/011, not recomputed). */
  daysWithoutSteps: number;
  /**
   * Days with data where at least one clinic has no valid no-lab figures
   * (db/017 not computed yet, or no step times): those rows are left out of
   * serviceStepsNoLab only. Computed on daysWithData - daysWithoutNoLab days.
   */
  daysWithoutNoLab: number;
  /** "แบบจังหวัด" (db/019). */
  provincial: HistoryProvincial;
  /** "เวลาแลป" (db/020). */
  labTat: HistoryLabTat;
  totals: Omit<HistoryClinic, "clinicCode" | "clinicName">;
  /** Visible clinics with at least one visit seen, in display order. */
  clinics: HistoryClinic[];
  /**
   * Comparison period: the same kind just before this one (previous day /
   * month / fiscal year / calendar year; range = the same number of days
   * before it), cut to the same elapsed part when this one is incomplete.
   * null when it is not completely within the available dates.
   */
  previous: { from: string; to: string; label: string; daysWithData: number; daysWithoutSegments: number } | null;
  /** "day" up to 62 days, else "month". One point = no chart. */
  granularity: "day" | "month";
  /** Clinic of trend / weekdays / hours; null = all visible clinics; set when ?clinic= is a clinic of the period. */
  trendClinicCode: string | null;
  trend: HistoryTrendPoint[];
  weekdays: HistoryWeekday[];
  hours: HistoryHour[];
};

/** Result of getOpdHistory(); messages are Thai and safe to show. */
export type OpdHistoryResult =
  | { status: "ok"; data: OpdHistory }
  /** Bad parameters. Limits are null when the database has no data. */
  | { status: "invalid"; message: string; minDate: string | null; maxDate: string | null }
  /** No finalized day at all. */
  | { status: "empty"; message: string };
