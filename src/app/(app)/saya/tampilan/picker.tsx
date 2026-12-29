"use client";
import { useState, useTransition } from "react";
import { Check, LogIn, Clock } from "lucide-react";
import { THEMES, type ThemeCode } from "@/lib/theme";
import { cx } from "@/components/ui";
import { setThemeAction } from "./actions";

/** Pemilih tema (Brief UI/UX M10): langsung berlaku tanpa muat ulang. */
export function ThemePicker({ current }: { current: ThemeCode }) {
  const [tema, setTema] = useState<ThemeCode>(current);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState<string | null>(null);
  const pick = (t: ThemeCode) => {
    setTema(t);
    document.documentElement.dataset.theme = t;
    document.cookie = `hl_tema=${t}; path=/; max-age=${365 * 24 * 3600}; samesite=lax`;
    setSaved(null);
    start(async () => {
      try {
        await setThemeAction(t);
        setSaved("Tersimpan di akun Anda");
      } catch {
        setSaved("Tema dipakai di perangkat ini, tetapi belum tersimpan di akun. Coba lagi nanti.");
      }
    });
  };
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Tema aplikasi" className="space-y-2">
        {THEMES.map((t) => {
          const on = t.kode === tema;
          return (
            <button
              key={t.kode}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(t.kode)}
              className={cx("flex min-h-[60px] w-full items-center gap-3 rounded-2xl border bg-white px-4 py-3 text-left transition", on ? "border-link ring-2 ring-link/30" : "border-slate-200 hover:bg-slate-50")}
            >
              <span className="flex -space-x-1.5" aria-hidden>
                {t.swatch.map((c, i) => <span key={i} className="h-6 w-6 rounded-full border-2 border-white shadow-sm" style={{ backgroundColor: c }} />)}
              </span>
              <span className="flex-1">
                <span className="block font-semibold">{t.nama}</span>
                <span className="block text-xs text-slate-500">{t.ket}</span>
              </span>
              {on && <Check className="h-5 w-5 text-link" aria-label="Dipilih" />}
            </button>
          );
        })}
      </div>
      <div>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Contoh</div>
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="font-semibold">13.00–15.00 · Heylocal <span className="ml-1 rounded bg-slate-900 px-1 text-[10px] font-bold text-white">TT</span></div>
          <span className="inline-flex items-center gap-1 rounded-full bg-soft-strong px-2 py-0.5 text-xs font-medium text-accent-text"><Clock className="h-3 w-3" aria-hidden />Absen dibuka</span>
          <div className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-primary font-semibold text-on-primary"><LogIn className="h-5 w-5" aria-hidden />Absen masuk</div>
        </div>
        <p className="mt-2 text-center text-xs text-slate-500" aria-live="polite">{pending ? "Menyimpan…" : saved ?? "Pilihan hanya mengubah tampilan akun Anda."}</p>
      </div>
    </div>
  );
}
