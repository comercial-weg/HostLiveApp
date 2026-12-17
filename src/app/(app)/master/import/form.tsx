"use client";
import { startTransition, useActionState } from "react";
import { Submit } from "@/components/form";
import { Field, Table, Td, input } from "@/components/ui";
import { importAction, ImportState } from "./actions";

export function ImportForm({ jenis }: { jenis: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importAction, null);
  const r = state?.result;
  return (
    <div className="space-y-4">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          // Kirim manual supaya file yang dipilih tidak dikosongkan setelah "Cek dulu".
          e.preventDefault();
          if (pending) return;
          const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
          startTransition(() => action(fd));
        }}
      >
        <input type="hidden" name="jenis" value={jenis} />
        <Field label="File Excel (.xlsx)">
          <input type="file" name="file" accept=".xlsx,.xls" required className={input} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Submit kind="secondary" name="mode" value="cek">Cek dulu (tanpa menyimpan)</Submit>
          <Submit name="mode" value="impor">Impor baris yang valid</Submit>
        </div>
        {pending && <p className="text-xs text-slate-500">Memproses…</p>}
      </form>
      {state?.error && <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{state.error}</div>}
      {r && (
        <div className="space-y-3">
          <div className={`rounded-md border px-3 py-2 text-sm ${r.gagal ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
            {r.dryRun ? "Hasil pengecekan" : "Impor selesai"}: {r.total} baris · {r.berhasil} {r.dryRun ? "siap diimpor" : "berhasil"}
            {r.diperbarui ? ` (${r.diperbarui} memperbarui data lama)` : ""} · {r.gagal} bermasalah
            {r.gagal > 0 && !r.dryRun ? ". Perbaiki baris bermasalah lalu impor ulang hanya baris tersebut." : ""}
          </div>
          {r.errors.length > 0 && (
            <Table head={["Baris", "Masalah", "Data"]}>
              {r.errors.map((e) => (
                <tr key={e.baris}>
                  <Td className="font-mono">{e.baris}</Td>
                  <Td className="text-rose-700">
                    <ul className="list-disc pl-4">{e.pesan.map((p, i) => <li key={i}>{p}</li>)}</ul>
                  </Td>
                  <Td className="text-xs text-slate-500">{Object.entries(e.data).filter(([, v]) => v).slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(" · ")}</Td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      )}
    </div>
  );
}
