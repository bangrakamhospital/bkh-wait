import type { LiveOrigin, OriginAverage, OriginWaiting } from "@/lib/opd/origin-types";

/** Filter value meaning "everything". */
export const ALL = "__all__";
const NO_ORIGIN = "__none__";

export type ClinicRef = { clinicCode: string; clinicName: string };

/** HOSxP may have no origin department ("" code and name). */
export const originLabel = (name: string, code: string): string =>
  name.trim() !== "" ? name : code !== "" ? `รหัส ${code}` : "ไม่ระบุแผนกต้นทาง";

export const originKey = (code: string): string => (code === "" ? NO_ORIGIN : code);

/** Distinct origins as select options, sorted by name. */
export function originOptions(items: { originCode: string; originName: string }[], allLabel: string) {
  const seen = new Map<string, string>();
  for (const i of items) {
    const k = originKey(i.originCode);
    if (!seen.has(k)) seen.set(k, originLabel(i.originName, i.originCode));
  }
  const rest = [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "th"));
  return [{ value: ALL, label: allLabel }, ...rest];
}

/** Rooms that have rows, in the given (board) order; unknown room codes last, shown by code. */
export function clinicOptions(items: { clinicCode: string }[], clinics: ClinicRef[], allLabel: string) {
  const codes = new Set(items.map((i) => i.clinicCode));
  const known = clinics.filter((c) => codes.has(c.clinicCode));
  const knownCodes = new Set(known.map((c) => c.clinicCode));
  const unknown = [...codes].filter((c) => !knownCodes.has(c)).map((c) => ({ clinicCode: c, clinicName: c }));
  return [{ value: ALL, label: allLabel }, ...[...known, ...unknown].map((c) => ({ value: c.clinicCode, label: c.clinicName }))];
}

/** Keeps a filter value only while it is still one of the options. */
export const validOr = (value: string, options: { value: string }[]): string =>
  options.some((o) => o.value === value) ? value : ALL;

export type Group<T> = { clinicCode: string; clinicName: string; items: T[] };

/** Rows grouped by room in the order of `options` (clinicOptions without the "all" entry). */
export function groupByClinic<T extends { clinicCode: string }>(items: T[], rooms: { value: string; label: string }[]): Group<T>[] {
  return rooms
    .filter((r) => r.value !== ALL)
    .map((r) => ({ clinicCode: r.value, clinicName: r.label, items: items.filter((i) => i.clinicCode === r.value) }))
    .filter((g) => g.items.length > 0);
}

/** Count waiting + over-limit: most over-limit first, then most waiting, then name. */
export function sortLive(rows: LiveOrigin[]): LiveOrigin[] {
  const over = (o: LiveOrigin) => o.waitingScreen.over180 + o.waitingDoctor.over180;
  const wait = (o: LiveOrigin) => o.waitingScreen.count + o.waitingDoctor.count;
  return [...rows].sort(
    (a, b) =>
      over(b) - over(a) ||
      wait(b) - wait(a) ||
      originLabel(a.originName, a.originCode).localeCompare(originLabel(b.originName, b.originCode), "th"),
  );
}

function sumWaiting(list: OriginWaiting[]): OriginWaiting {
  const longest = list.flatMap((w) => (w.longestMinutes === null ? [] : [w.longestMinutes]));
  return {
    count: list.reduce((s, w) => s + w.count, 0),
    over180: list.reduce((s, w) => s + w.over180, 0),
    longestMinutes: longest.length > 0 ? Math.max(...longest) : null,
  };
}

/** Averages are combined only by weighting each with its n (they are rounded: the result is approximate). */
function weightedAverage(list: OriginAverage[]): OriginAverage {
  const used = list.filter((a) => a.avgMinutes !== null && a.n > 0);
  const n = used.reduce((s, a) => s + a.n, 0);
  if (n === 0) return { avgMinutes: null, n: 0 };
  return { avgMinutes: used.reduce((s, a) => s + (a.avgMinutes ?? 0) * a.n, 0) / n, n };
}

export type LiveTotals = Pick<LiveOrigin, "waitingScreen" | "waitingDoctor" | "seen" | "regToScreen" | "screenToDoctor" | "leftWithoutDoctor" | "offsite">;

/** One origin across several rooms: counts and over-limit summed, longest = maximum, averages weighted by n. */
export function combineLive(rows: LiveOrigin[]): LiveTotals {
  return {
    waitingScreen: sumWaiting(rows.map((r) => r.waitingScreen)),
    waitingDoctor: sumWaiting(rows.map((r) => r.waitingDoctor)),
    seen: rows.reduce((s, r) => s + r.seen, 0),
    regToScreen: weightedAverage(rows.map((r) => r.regToScreen)),
    screenToDoctor: weightedAverage(rows.map((r) => r.screenToDoctor)),
    leftWithoutDoctor: rows.reduce((s, r) => s + r.leftWithoutDoctor, 0),
    offsite: rows.reduce((s, r) => s + (r.offsite ?? 0), 0),
  };
}
