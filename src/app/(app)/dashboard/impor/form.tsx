"use client";
import { startTransition, useActionState } from "react";
import { Submit } from "@/components/form";
import { Badge, Field, Table, Td, input, cx } from "@/components/ui";
import { sellerImportAction, type SellerImportState } from "./actions";

const STATUS: Record<string, { label: string; tone: "green" | "amber" | "blue" | "red" | "gray" }> = {
  valid: { label: "Valid (sama)", tone: "green" },
  selisih: { label: "Selisih", tone: "amber" },
  baru: { label: "Baru dari file", tone: "blue" },
  tidak_cocok: { label: "Tidak cocok", tone: "red" },
  ganda: { label: "Ganda", tone: "red" },
  tidak_terbaca: { label: "Tidak terbaca", tone: "red" },
  terkunci: { label: "Minggu dikunci", tone: "gray" },
};

const rp = (n: number | null) => (n === null ? "-" : n.toLocaleString("id-ID", { maximumFractionDigits: 2 }));

export function SellerImportForm({ brands, platforms, labels }: { brands: { id: string; nama: string }[]; platforms: { id: string; nama: string }[]; labels: Record<string, string> }) {
  const [state, action, pending] = useActionState<SellerImportState, FormData>(sellerImportAction, null);
  const p = state?.preview;
  const siap = p ? p.ringkasan.selisih + p.ringkasan.baru : 0;
  return (
    <div className="space-y-4">
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          // Kirim manual supaya file tetap terpilih setelah "Pratinjau".
          e.preventDefault();
          if (pending) return;
          const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
          if (fd.get("mode") === "terapkan" && !window.confirm("Terapkan hasil impor? Angka file menjadi acuan final untuk baris selisih, dan perubahan tercatat di log.")) return;
          startTransition(() => action(fd));
        }}
      >
        <Field label="Platform">
          <select name="platform_id" required className={input} defaultValue="">
            <option value="" disabled>— Pilih —</option>
            {platforms.map((x) => <option key={x.id} value={x.id}>{x.nama}</option>)}
          </select>
        </Field>
        <Field label="Brand">
          <select name="brand_id" required className={input} defaultValue="">
            <option value="" disabled>— Pilih —</option>
            {brands.map((x) => <option key={x.id} value={x.id}>{x.nama}</option>)}
          </select>
        </Field>
        <Field label="File export (.xlsx / .csv)">
          <input type="file" name="file" accept=".xlsx,.xls,.csv" required className={input} />
        </Field>
        <div className="flex flex-wrap gap-2 sm:col-span-3">
          <Submit kind="secondary" name="mode" value="pratinjau">Pratinjau (tanpa menyimpan)</Submit>
          {p && !state?.applied && siap > 0 && <Submit name="mode" value="terapkan">Terapkan {siap} baris</Submit>}
        </div>
        {pending && <p className="text-xs text-slate-500 sm:col-span-3">Memproses…</p>}
      </form>
      {state?.error && <div className="whitespace-pre-line rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{state.error}</div>}
      {state?.applied && state.message && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{state.message}</div>}
      {p && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-sm">
            {Object.entries(p.ringkasan).filter(([, n]) => n).map(([k, n]) => <Badge key={k} tone={STATUS[k].tone}>{STATUS[k].label}: {n}</Badge>)}
          </div>
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer">Kolom yang dikenali ({p.kolom.filter((k) => k.field).length} dari {p.kolom.length})</summary>
            <ul className="mt-1 grid gap-0.5 sm:grid-cols-2">
              {p.kolom.map((k) => <li key={k.header} className={cx(!k.field && "text-slate-400")}>{k.header} → {k.field ? labels[k.field] ?? k.field : "diabaikan"}</li>)}
            </ul>
          </details>
          <Table head={["Baris", "Status", "Waktu di file", "Sesi terjadwal", "Rincian"]}>
            {p.rows.map((r) => (
              <tr key={r.baris} className="align-top">
                <Td className="font-mono">{r.baris}</Td>
                <Td><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></Td>
                <Td className="whitespace-nowrap text-xs">{r.mulai ? new Date(r.mulai).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }) : "-"}</Td>
                <Td className="text-xs">{r.sesi ?? "-"}</Td>
                <Td className="text-xs">
                  {r.pesan && <div className="text-rose-700">{r.pesan}</div>}
                  {r.status === "selisih" && (
                    <ul>{r.diff.map((d) => <li key={d.field}>{labels[d.field] ?? d.field}: {rp(d.lama)} → <b>{rp(d.baru)}</b></li>)}</ul>
                  )}
                  {r.status === "baru" && <span>{Object.keys(r.values).length} angka akan dibuat dari file (GMV {rp(r.values.gmv ?? null)})</span>}
                  {r.status === "valid" && <span className="text-slate-500">Semua angka sama dengan laporan.</span>}
                </Td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </div>
  );
}
