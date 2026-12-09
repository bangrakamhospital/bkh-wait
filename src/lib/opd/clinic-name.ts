/**
 * Display names of clinics. HOSxP names carry notes for the registration staff
 * in brackets, e.g. "ห้องตรวจโรคทั่วไป (รอพบแพทย์ ห้ามนัด)": the pages show
 * "ห้องตรวจโรคทั่วไป". Display only: the stored names (PG), the HOSxP reads
 * and the APIs (/api/v1/*, /api/opd/*) keep the full name.
 *
 * No server-only import: pages, client components and the 3D scene share it.
 */

/** "(…)" or full-width "（…）" with the spaces before it. */
const NOTE = /\s*[(（][^)）]*[)）]/g;

/** The name without its bracket notes; the full name when nothing would be left. */
export function stripClinicNote(name: string): string {
  // A note between two words leaves one space: "คลินิก D（ห้ามนัด）สมมติ" -> "คลินิก D สมมติ".
  const s = name.replace(NOTE, " ").replace(/\s{2,}/g, " ").trim();
  return s || name;
}

/**
 * Display name of each full name in the list. Different full names that would
 * end up the same after stripping keep their full names (the note is then
 * what tells them apart).
 */
export function clinicDisplayNames(names: Iterable<string>): Map<string, string> {
  const byShort = new Map<string, Set<string>>();
  for (const full of names) {
    const short = stripClinicNote(full);
    const set = byShort.get(short) ?? new Set<string>();
    set.add(full);
    byShort.set(short, set);
  }
  const out = new Map<string, string>();
  for (const [short, fulls] of byShort) {
    for (const full of fulls) out.set(full, fulls.size > 1 ? full : short);
  }
  return out;
}

/** The items with clinicName replaced by its display name (collisions resolved within the list). */
export function withClinicDisplayNames<T extends { clinicName: string }>(items: readonly T[]): T[] {
  const names = clinicDisplayNames(items.map((i) => i.clinicName));
  return items.map((i) => {
    const name = names.get(i.clinicName) ?? i.clinicName;
    return name === i.clinicName ? i : { ...i, clinicName: name };
  });
}
