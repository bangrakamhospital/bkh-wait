/** Small fetch helpers of the /lab/entry client components (JSON, { error } contract). */

export async function apiJson<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    cache: "no-store",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(body?.error ?? "ทำรายการไม่สำเร็จ กรุณาลองใหม่");
  return body as T;
}

export const errText = (e: unknown, fallback = "ทำรายการไม่สำเร็จ"): string => (e instanceof Error ? e.message : fallback);

/** Input value of an optional number. */
export const numIn = (v: number | null | undefined): string => (v === null || v === undefined ? "" : String(v));

/** Optional number of an input ("" -> null; invalid text kept for the server message). */
export const numOut = (v: string): number | string | null => {
  const s = v.trim();
  if (!s) return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
};
