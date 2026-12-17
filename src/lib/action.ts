export type ActionResult = { ok: boolean; error?: string; message?: string; redirect?: string; data?: unknown };

/** Membungkus server action: galat aturan bisnis ditampilkan ke pengguna, bukan crash. */
export function safe<A extends unknown[]>(fn: (...a: A) => Promise<ActionResult | void>) {
  return async (...a: A): Promise<ActionResult> => {
    try {
      return (await fn(...a)) ?? { ok: true };
    } catch (e) {
      // redirect() dari Next dilempar sebagai error khusus; teruskan.
      if (e && typeof e === "object" && "digest" in e && String((e as { digest: string }).digest).startsWith("NEXT_")) throw e;
      console.error(e);
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
}

export function str(fd: FormData, k: string) {
  return String(fd.get(k) ?? "").trim();
}

export function numOrNull(fd: FormData, k: string): number | null {
  const v = str(fd, k);
  if (v === "") return null;
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function bool(fd: FormData, k: string) {
  const v = fd.get(k);
  return v === "on" || v === "true" || v === "1";
}
