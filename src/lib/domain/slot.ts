/**
 * Klasifikasi slot jadwal (Dokumen Revisi poin 3).
 * Modul murni tanpa akses database, aman dipakai di server maupun klien.
 *
 *  lengkap    : host terpenuhi dan OP terpenuhi (atau slot tidak butuh OP)
 *  tanpa_op   : host terpenuhi, OP kosong → normal, OP tidak wajib, TANPA peringatan
 *  tanpa_host : host kurang, OP sudah ada → perlu keputusan
 *  kosong     : host dan OP sama-sama kosong → satu-satunya kondisi peringatan
 *  batal      : slot dibatalkan
 */
export type SlotKelas = "lengkap" | "tanpa_op" | "tanpa_host" | "kosong" | "batal";

type SesiMin = { status: string; butuh_host?: number | null; butuh_op?: number | null };

export function slotKelas(s: SesiMin, hosts: number, ops: number): SlotKelas {
  if (s.status === "batal") return "batal";
  const butuhHost = s.butuh_host ?? 1;
  const butuhOp = s.butuh_op ?? 0;
  const hostOk = hosts >= butuhHost;
  if (hostOk) return butuhOp > 0 && ops < butuhOp ? "tanpa_op" : "lengkap";
  return ops > 0 || hosts > 0 ? "tanpa_host" : "kosong";
}

/** Slot yang host-nya belum terpenuhi: wajib diberi keputusan sebelum jadwal terbit. */
export function perluKeputusan(k: SlotKelas) {
  return k === "tanpa_host" || k === "kosong";
}

export const SLOT_KELAS: Record<SlotKelas, { label: string; chip: string; baris: string; kartu: string; alert: boolean }> = {
  lengkap: { label: "Lengkap", chip: "bg-emerald-100 text-emerald-800 ring-emerald-200", baris: "", kartu: "border-slate-200 bg-white", alert: false },
  tanpa_op: { label: "Host terisi · tanpa OP", chip: "bg-sky-100 text-sky-800 ring-sky-200", baris: "", kartu: "border-slate-200 bg-white", alert: false },
  tanpa_host: { label: "Host kosong", chip: "bg-amber-100 text-amber-900 ring-amber-300", baris: "bg-amber-50/60", kartu: "border-amber-300 bg-amber-50", alert: false },
  kosong: { label: "Kosong total", chip: "bg-rose-600 text-white ring-rose-700", baris: "bg-rose-50", kartu: "border-rose-400 bg-rose-50 ring-1 ring-rose-300", alert: true },
  batal: { label: "Batal", chip: "bg-slate-100 text-slate-500 ring-slate-200", baris: "opacity-60", kartu: "border-slate-200 bg-slate-50 opacity-60", alert: false },
};
