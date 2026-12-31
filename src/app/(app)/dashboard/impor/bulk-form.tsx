"use client";
import { startTransition, useActionState } from "react";
import { Submit } from "@/components/form";
import { Badge, Field, input } from "@/components/ui";
import { bulkImportAction, type BulkImportState } from "./actions";

const rp = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 0 });
const TONE = { diterima: "green", ditolak: "red", dilewati: "gray" } as const;
const LABEL = { diterima: "Dikenali", ditolak: "Ditolak", dilewati: "Dilewati" } as const;

/** Spesifikasi U2/U4: unggah beberapa file mentah sekaligus, pratinjau dulu, lalu simpan. */
export function BulkImportForm({ brands, minggu }: { brands: { id: string; nama: string }[]; minggu: string }) {
  const [state, action, pending] = useActionState<BulkImportState, FormData>(bulkImportAction, null);
  const files = state?.files ?? [];
  const bisaSimpan = !state?.applied && files.some((f) => f.status === "diterima");
  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
          if (fd.get("mode") === "terapkan" && !window.confirm("Simpan semua file yang dikenali? Angka file menjadi acuan final dan perubahan tercatat di log.")) return;
          startTransition(() => action(fd));
        }}
      >
        <div className="sm:col-span-3">
          <Field label="File mentah (.xlsx / .csv, boleh beberapa)">
            <input type="file" name="files" multiple accept=".xlsx,.xls,.csv" required className={input} />
          </Field>
        </div>
        <Field label="Brand" hint="Kosongkan bila ID akun sudah dipasangkan di Data Master → Brand.">
          <select name="brand_id" className={input} defaultValue="">
            <option value="">Otomatis dari ID akun</option>
            {brands.map((x) => <option key={x.id} value={x.id}>{x.nama}</option>)}
          </select>
        </Field>
        <Field label="Minggu (Senin)" hint="Dipakai untuk file laporan yang tidak mencantumkan tanggal.">
          <input type="date" name="minggu" defaultValue={minggu} className={input} />
        </Field>
        <div className="flex flex-wrap items-end gap-2">
          <Submit kind="secondary" name="mode" value="pratinjau">Pratinjau</Submit>
          {bisaSimpan && <Submit name="mode" value="terapkan">Simpan</Submit>}
        </div>
        {pending && <p className="text-xs text-slate-500 sm:col-span-3">Memproses…</p>}
      </form>
      {state?.error && <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{state.error}</div>}
      {state?.applied && state.message && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{state.message}</div>}
      {files.length > 0 && (
        <ul className="space-y-2">
          {files.map((f, i) => {
            const bermasalah = f.preview?.rows.filter((r) => ["tidak_cocok", "ganda", "tidak_terbaca", "terkunci"].includes(r.status)) ?? [];
            return (
              <li key={i} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[f.status]}>{LABEL[f.status]}</Badge>
                  <span className="break-all font-medium">{f.nama}</span>
                  {f.label && <span className="text-slate-500">→ {f.label}{f.sesi ? " (data sesi)" : " (laporan)"}</span>}
                </div>
                {f.pesan && <p className={f.status === "diterima" ? "mt-1 text-amber-700" : "mt-1 text-rose-700"}>{f.pesan}</p>}
                {f.periode && <p className="mt-1 text-xs text-slate-500">Periode isi file: {f.periode.dari} s.d. {f.periode.sampai}</p>}
                {f.ringkas && (
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div><div className="text-slate-500">Sesi</div><b>{f.ringkas.baris}</b></div>
                    <div><div className="text-slate-500">Total GMV</div><b>Rp{rp(f.ringkas.gmv)}</b></div>
                    <div><div className="text-slate-500">Pesanan</div><b>{rp(f.ringkas.pesanan)}</b></div>
                    <div><div className="text-slate-500">Penonton</div><b>{rp(f.ringkas.penonton)}</b></div>
                  </div>
                )}
                {f.preview && (
                  <div className="mt-2 flex flex-wrap gap-1 text-xs">
                    {f.preview.ringkasan.baru > 0 && <Badge tone="blue">Baru dari file: {f.preview.ringkasan.baru}</Badge>}
                    {f.preview.ringkasan.selisih > 0 && <Badge tone="amber">Diperbarui ke angka file: {f.preview.ringkasan.selisih}</Badge>}
                    {f.preview.ringkasan.valid > 0 && <Badge tone="green">Sudah sama: {f.preview.ringkasan.valid}</Badge>}
                    {(f.ringkas?.perluCek ?? 0) > 0 && <Badge tone="red">Selisih dengan foto: {f.ringkas!.perluCek}</Badge>}
                    {bermasalah.length > 0 && <Badge tone="red">Baris bermasalah: {bermasalah.length}</Badge>}
                  </div>
                )}
                {bermasalah.length > 0 && (
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-slate-600">Lihat baris bermasalah</summary>
                    <ul className="mt-1 space-y-0.5">
                      {bermasalah.slice(0, 50).map((r) => <li key={r.baris}>Baris {r.baris}: {r.pesan}</li>)}
                    </ul>
                  </details>
                )}
                {f.hasil && <p className="mt-1 text-xs text-emerald-700">Tersimpan: {f.hasil.dibuat} dibuat, {f.hasil.diperbarui} diperbarui, {f.hasil.valid} terverifikasi.</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
