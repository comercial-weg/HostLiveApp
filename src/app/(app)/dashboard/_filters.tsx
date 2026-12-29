import { Filters } from "@/lib/domain/analytics";
import { Lookups } from "@/lib/domain/common";
import { input } from "@/components/ui";

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

export function FilterBar({ f, L, brandIds, action = "/dashboard", showPeople = true, extra }: { f: Filters; L: Lookups; brandIds: string[] | "all"; action?: string; showPeople?: boolean; extra?: Record<string, string> }) {
  const brands = L.brands.filter((b) => brandIds === "all" || brandIds.includes(b.id));
  const people = L.users.filter((u) => L.profile.has(u.id) || L.rolesOf(u.id).some((r) => r.startsWith("host_") || r.startsWith("op_")));
  return (
    <form action={action} className="no-print mb-4 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 text-xs sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-9">
      {Object.entries(extra ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label>Dari<input type="date" name="from" defaultValue={f.from} className={input} /></label>
      <label>Sampai<input type="date" name="to" defaultValue={f.to} className={input} /></label>
      <label>Brand
        <select name="brand" defaultValue={f.brand} className={input}>
          <option value="">Semua</option>
          {brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
        </select>
      </label>
      <label>Platform
        <select name="platform" defaultValue={f.platform} className={input}>
          <option value="">Semua</option>
          {L.platforms.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
        </select>
      </label>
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
      <label>Hari kampanye
        <select name="kampanye" defaultValue={f.kampanye} className={input}>
          <option value="">Semua</option>
          <option value="kampanye">Kampanye</option>
          <option value="biasa">Hari biasa</option>
        </select>
      </label>
      <div className="flex items-end"><button className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary">Terapkan</button></div>
    </form>
  );
}
