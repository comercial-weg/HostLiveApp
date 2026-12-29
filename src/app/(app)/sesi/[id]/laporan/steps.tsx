"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { btn, cx } from "@/components/ui";

const Ctx = createContext<{ step: number; go: (n: number) => void }>({ step: 1, go: () => undefined });
const STEPS = ["Angka utama", "Bukti dan produk", "Periksa dan kirim"];

/**
 * Laporan tiga langkah (Brief UI/UX M5). Semua field tetap di satu form,
 * langkah lain hanya disembunyikan, jadi Simpan draf/Ajukan mengirim semuanya.
 * Isian juga disimpan di perangkat setiap berubah, supaya bisa dilanjutkan
 * setelah aplikasi tertutup sebelum sempat disimpan.
 */
export function ReportSteps({ storageKey, savedAt, children }: { storageKey: string; savedAt: string; children: React.ReactNode }) {
  const [step, setStep] = useState(1);
  const [restore, setRestore] = useState<{ at: string; values: Record<string, string> } | null>(null);
  const [localAt, setLocalAt] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const form = () => box.current?.closest("form") ?? null;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const d = JSON.parse(raw) as { at: string; values: Record<string, string> };
      if (d.at > (savedAt || "")) setRestore(d);
      else localStorage.removeItem(storageKey);
    } catch { /* abaikan */ }
  }, [storageKey, savedAt]);

  useEffect(() => {
    const f = form();
    if (!f) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const values: Record<string, string> = {};
        for (const el of Array.from(f.elements) as HTMLInputElement[]) {
          if (!el.name || el.type === "file" || el.type === "hidden" || el.type === "submit") continue;
          values[el.name] = el.type === "checkbox" ? (el.checked ? "1" : "") : el.value;
        }
        const at = new Date().toISOString();
        localStorage.setItem(storageKey, JSON.stringify({ at, values }));
        setLocalAt(at);
      }, 600);
    };
    f.addEventListener("input", save);
    f.addEventListener("change", save);
    const clear = () => localStorage.removeItem(storageKey);
    f.addEventListener("submit", clear);
    return () => { f.removeEventListener("input", save); f.removeEventListener("change", save); f.removeEventListener("submit", clear); };
  }, [storageKey]);

  const doRestore = () => {
    const f = form();
    if (!f || !restore) return;
    for (const [k, v] of Object.entries(restore.values)) {
      const el = f.elements.namedItem(k) as HTMLInputElement | null;
      if (!el || !("value" in el)) continue;
      if (el.type === "checkbox") el.checked = v === "1";
      else el.value = v;
    }
    setRestore(null);
  };

  const go = useCallback((n: number) => {
    setStep(n);
    box.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, []);

  return (
    <Ctx.Provider value={{ step, go }}>
      <div ref={box} className="scroll-mt-20">
        {restore && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Ada isian yang belum tersimpan di perangkat ini ({new Date(restore.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })}).
            <span className="flex gap-2">
              <button type="button" className={btn.secondary} onClick={() => { localStorage.removeItem(storageKey); setRestore(null); }}>Abaikan</button>
              <button type="button" className={btn.primary} onClick={doRestore}>Lanjutkan isian</button>
            </span>
          </div>
        )}
        <ol className="mb-4 grid grid-cols-3 gap-1 text-center text-xs" aria-label="Langkah laporan">
          {STEPS.map((l, i) => (
            <li key={l}>
              <button type="button" onClick={() => go(i + 1)} aria-current={step === i + 1 ? "step" : undefined}
                className={cx("w-full rounded-xl px-1 py-2", step === i + 1 ? "bg-primary font-semibold text-on-primary" : step > i + 1 ? "bg-soft text-accent-text" : "bg-slate-100 text-slate-500")}>
                <span className="block text-base font-bold">{i + 1}</span>{l}
              </button>
            </li>
          ))}
        </ol>
        {children}
        {localAt && <p className="mt-2 text-center text-xs text-slate-400">Isian tersimpan di perangkat {new Date(localAt).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })}</p>}
      </div>
    </Ctx.Provider>
  );
}

export function Step({ n, children }: { n: number; children: React.ReactNode }) {
  const { step, go } = useContext(Ctx);
  return (
    <div hidden={step !== n} className="space-y-4">
      {children}
      {n < STEPS.length && (
        <div className="flex gap-2 pt-1">
          {n > 1 && <button type="button" className={cx(btn.secondary, "flex-1")} onClick={() => go(n - 1)}>Kembali</button>}
          <button type="button" className={cx(btn.big, "flex-1")} onClick={() => go(n + 1)}>Lanjut: {STEPS[n].toLowerCase()}</button>
        </div>
      )}
    </div>
  );
}

/** Ringkasan isian di langkah 3: angka utama, AOV otomatis, dan field wajib yang masih kosong. */
export function ReviewSummary({ fields, aovLabel = "AOV dihitung otomatis" }: { fields: { key: string; label: string; required: boolean }[]; aovLabel?: string }) {
  const { step, go } = useContext(Ctx);
  const ref = useRef<HTMLDivElement>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  useEffect(() => {
    if (step !== 3) return;
    const f = ref.current?.closest("form");
    if (!f) return;
    const v: Record<string, string> = {};
    for (const x of fields) v[x.key] = (f.elements.namedItem(x.key) as HTMLInputElement | null)?.value ?? "";
    setVals(v);
  }, [step, fields]);
  const n = (k: string) => Number(vals[k] || 0);
  const missing = fields.filter((f) => f.required && !vals[f.key]);
  const fmt = (x: number) => x.toLocaleString("id-ID");
  return (
    <div ref={ref} className="space-y-3">
      <dl className="grid grid-cols-2 gap-2">
        {fields.filter((f) => f.required).slice(0, 8).map((f) => (
          <div key={f.key} className="rounded-xl bg-slate-50 px-3 py-2">
            <dt className="text-xs text-slate-500">{f.label}</dt>
            <dd className={cx("text-lg font-bold tabular-nums", !vals[f.key] && "text-rose-600")}>{vals[f.key] ? (f.key === "gmv" ? `Rp ${fmt(n(f.key))}` : fmt(n(f.key))) : "kosong"}</dd>
          </div>
        ))}
      </dl>
      {n("gmv") > 0 && n("pesanan") > 0 && <p className="text-sm text-slate-600">{aovLabel}: <b>Rp {fmt(Math.round(n("gmv") / n("pesanan")))}</b></p>}
      {missing.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          Masih kosong: {missing.map((m) => m.label).join(", ")}. <button type="button" className="font-semibold underline" onClick={() => go(1)}>Lengkapi</button>
        </div>
      )}
    </div>
  );
}
