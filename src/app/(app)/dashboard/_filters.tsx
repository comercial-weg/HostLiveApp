import { Filters } from "@/lib/domain/analytics";
import { Lookups } from "@/lib/domain/common";
import { JENIS_LIVE } from "@/lib/domain/kpi";
import { input, cx } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

/**
 * Filter dashboard (Brief UI/UX bagian 11, Dokumen Revisi poin 11.1): tiga
 * filter utama (periode, brand, platform); host, hari, slot jam, dan jenis
 * live di "Filter lain". Filter langsung berlaku dan tersimpan di URL.
 */
export function FilterBar({ f, L, brandIds, action = "/dashboard", showPeople = true, extra }: { f: Filters; L: Lookups; brandIds: string[] | "all"; action?: string; showPeople?: boolean; extra?: Record<string, string> }) {
  const brands = L.brands.filter((b) => brandIds === "all" || brandIds.includes(b.id));
  const people = L.users.filter((u) => L.profile.has(u.id) || L.rolesOf(u.id).some((r) => r.startsWith("host_") || r.startsWith("op_")));
  const lain = [showPeople && f.user, f.hari, f.jam, f.kampanye].filter(Boolean).length;
  return (
    <AutoForm action={action} className="no-print mb-4 rounded-xl border border-slate-200 bg-white p-3 text-xs">
      {Object.entries(extra ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label>Dari<input type="date" name="from" defaultValue={f.from} className={input} /></label>
        <label>Sampai<input type="date" name="to" defaultValue={f.to} className={input} /></label>
        <label>Brand
          <select name="brand" defaultValue={f.brand} className={input}>
            <option value="">Semua brand</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
          </select>
        </label>
        <label>Platform
          <select name="platform" defaultValue={f.platform} className={input}>
            <option value="">Semua platform</option>
            {L.platforms.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
          </select>
        </label>
      </div>
      <details className="mt-2" open={lain > 0}>
        <summary className="cursor-pointer text-slate-600">Filter lain{lain ? ` (${lain} aktif)` : ""}</summary>
        <div className={cx("mt-2 grid grid-cols-2 gap-2", showPeople ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
          {showPeople && (
            <label>Host / OP
              <select name="user" defaultValue={f.user} className={input}>
                <option value="">Semua</option>
                {people.map((u) => <option key={u.id} value={u.id}>{u.nama_panggilan || u.nama_lengkap}</option>)}
              </select>
            </label>
          )}
          <label>Hari
            <select name="hari" defaultValue={f.hari} className={input}>
              <option value="">Semua</option>
              {[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{HARI[d]}</option>)}
            </select>
          </label>
          <label>Slot jam
            <select name="jam" defaultValue={f.jam} className={input}>
              <option value="">Semua</option>
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}.00</option>)}
            </select>
          </label>
          <label>Jenis live
            <select name="kampanye" defaultValue={f.kampanye} className={input}>
              <option value="">Semua</option>
              {JENIS_LIVE.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
      </details>
      <noscript><button className="mt-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary">Terapkan</button></noscript>
    </AutoForm>
  );
}
