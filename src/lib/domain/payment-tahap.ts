import type { Row } from "../db/schema";

/** Alur status pembayaran 5 langkah (Spesifikasi bagian 4). */
export type TahapBayar = "draf" | "diajukan" | "dikembalikan" | "disetujui" | "dibayar";
export const TAHAP_LABEL: Record<TahapBayar, string> = { draf: "Draf", diajukan: "Diajukan", dikembalikan: "Dikembalikan", disetujui: "Disetujui", dibayar: "Dibayar" };
export const TAHAP_TONE: Record<TahapBayar, "gray" | "amber" | "red" | "blue" | "green"> = { draf: "gray", diajukan: "amber", dikembalikan: "red", disetujui: "blue", dibayar: "green" };

export function tahapRequest(status: string): TahapBayar {
  if (status === "dibayar") return "dibayar";
  if (status === "disetujui") return "disetujui";
  if (status === "ditolak") return "dikembalikan";
  if (status === "diajukan" || status === "disetujui_sebagian") return "diajukan";
  return "draf";
}

/** Tahap periode: Draf sampai diajukan; Dikembalikan bila ada pengajuan terbaru yang dikembalikan. */
export function tahapPeriode(p: Pick<Row<"payment_periods">, "id" | "status">, latest: Pick<Row<"payment_requests">, "status">[]): TahapBayar {
  if (p.status === "dibayar" || p.status === "ditutup") return "dibayar";
  if (p.status === "disetujui") return "disetujui";
  if (p.status === "diajukan") return "diajukan";
  return latest.some((r) => r.status === "ditolak") ? "dikembalikan" : "draf";
}

