"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtRasio, fmtRoas, hitungRoas } from "@/lib/domain/roas-calc";
import { cx, rupiah } from "@/components/ui";
import { saveRoasPilihanAction } from "./actions";

type Item = { kode: string; label: string; nilai: number | null; rincian: string };

/**
 * Brief ROAS bagian 4: angka utama di atas, daftar item dengan centang di bawahnya.
 * Centang langsung menghitung ulang (tanpa memuat ulang) dan tersimpan per pengguna.
 */
export function RoasPanel({ gmv, items, awal, diskon }: { gmv: number; items: Item[]; awal: string[]; diskon: number | null }) {
  const [on, setOn] = useState(() => new Set(awal));
  const first = useRef(true);
  const h = useMemo(() => hitungRoas(gmv, items, on), [gmv, items, on]);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void saveRoasPilihanAction([...on]), 700);
    return () => clearTimeout(t);
  }, [on]);

  const toggle = (k: string) =>
    setOn((cur) => {
      const n = new Set(cur);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-live="polite">
        <Angka label="ROAS live" nilai={fmtRoas(h.roas)} sub="GMV ÷ biaya dicentang · makin tinggi makin baik" besar />
        <Angka label="Rasio biaya" nilai={fmtRasio(h.rasio)} sub="Biaya ÷ GMV · makin rendah makin baik" besar />
        <Angka label="Total GMV" nilai={rupiah(gmv)} sub="Laporan terverifikasi" />
        <Angka label="Total biaya" nilai={h.ikut.length ? rupiah(h.total) : "-"} sub={`${h.ikut.length} item dicentang`} />
      </section>
      <p className="rounded-xl border border-soft-strong bg-soft px-3 py-2 text-sm">
        <span className="font-medium">ROAS ini menghitung:</span> {h.ikut.length ? h.ikut.join(", ") : "belum ada item yang dicentang"}.
      </p>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm lg:rounded-xl">
        <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">Item biaya</h2>
        <ul className="divide-y divide-slate-100">
          {items.map((i) => {
            const checked = on.has(i.kode);
            const persen = checked && i.nilai !== null && h.total > 0 ? (i.nilai / h.total) * 100 : null;
            return (
              <li key={i.kode}>
                <label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3">
                  <input type="checkbox" checked={checked} onChange={() => toggle(i.kode)} className="h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
                  <span className="min-w-0 flex-1">
                    <span className={cx("block font-medium", !checked && "text-slate-500")}>{i.label}</span>
                    <span className="block text-xs text-slate-500">{i.rincian}</span>
                  </span>
                  <span className="text-right">
                    <span className={cx("block tabular-nums", i.nilai === null ? "text-sm text-slate-400" : checked ? "font-semibold" : "text-slate-400")}>
                      {i.nilai === null ? "Belum ada data" : rupiah(i.nilai)}
                    </span>
                    <span className="block text-xs tabular-nums text-slate-500">{persen === null ? "" : `${persen.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm">
          <span>
            <span className="font-medium">Total diskon & voucher</span>
            <span className="block text-xs text-slate-500">Sudah terpotong dari GMV · info saja, tidak masuk ROAS</span>
          </span>
          <span className={cx("tabular-nums", diskon === null && "text-slate-400")}>{diskon === null ? "Belum ada data" : rupiah(diskon)}</span>
        </div>
      </section>
    </div>
  );
}

function Angka({ label, nilai, sub, besar }: { label: string; nilai: string; sub: string; besar?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:rounded-xl">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cx("mt-1 truncate font-semibold tabular-nums", besar ? "text-3xl" : "text-lg")}>{nilai}</div>
      <div className="mt-1 text-[11px] leading-tight text-slate-500">{sub}</div>
    </div>
  );
}
