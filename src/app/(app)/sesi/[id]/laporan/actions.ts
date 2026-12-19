"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, bool, numOrNull, safe, str } from "@/lib/action";
import { addEvent, confirmReport, REPORT_FIELDS, saveReport, TRAFFIC_SOURCES } from "@/lib/domain/tracker";
import { wibToIso } from "@/lib/time";

function dtLocalToIso(v: string) {
  if (!v) return "";
  const [d, t] = v.split("T");
  return d && t ? wibToIso(d, t.slice(0, 5)) : "";
}

/**
 * Revisi #7: dari nilai hasil baca foto yang diterapkan di form (`ocr_values`),
 * simpan hanya isian yang nilai akhirnya masih sama (tidak diubah manual).
 */
function ocrFieldsFrom(fd: FormData, values: Record<string, number | null>) {
  let ocr: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(str(fd, "ocr_values") || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ocr = parsed;
  } catch {
    ocr = {};
  }
  const out: Record<string, string | number> = {};
  const same = (k: string, val: number | null) => val !== null && ocr[k] !== undefined && ocr[k] !== "" && Number(ocr[k]) === val;
  for (const f of REPORT_FIELDS) if (same(f.key, values[f.key])) out[f.key] = values[f.key]!;
  for (const i of [1, 2, 3]) {
    const pid = str(fd, `produk_${i}`);
    if (pid && ocr[`produk_${i}`] === pid) out[`produk_${i}`] = pid;
    for (const k of [`qty_${i}`, `gmvp_${i}`]) if (same(k, numOrNull(fd, k))) out[k] = numOrNull(fd, k)!;
  }
  return out;
}

export const saveReportAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker");
  const sessionId = str(fd, "session_id");
  const submit = str(fd, "submit") === "1";
  const values = Object.fromEntries(REPORT_FIELDS.map((f) => [f.key, numOrNull(fd, f.key)]));
  // Screenshot manual + foto dashboard yang dipakai baca otomatis (disimpan sebagai bukti).
  const files = [...fd.getAll("screenshot"), ...fd.getAll("foto_dashboard")].filter((f): f is File => typeof f === "object" && "size" in f && f.size > 0);
  for (const f of files) {
    if (!f.type.startsWith("image/")) return { ok: false, error: "Screenshot harus berupa gambar." };
    if (f.size > 3 * 1024 * 1024) return { ok: false, error: "Ukuran screenshot maksimal 3 MB per gambar." };
  }
  const res = await saveReport(
    u,
    await actorOf(u),
    sessionId,
    {
      mulai_aktual: dtLocalToIso(str(fd, "mulai_aktual")),
      selesai_aktual: dtLocalToIso(str(fd, "selesai_aktual")),
      values,
      ada_iklan: bool(fd, "ada_iklan"),
      sumber_trafik: Object.fromEntries(TRAFFIC_SOURCES.map((t) => [t.key, numOrNull(fd, `trafik_${t.key}`)])),
      catatan: str(fd, "catatan"),
      products: [1, 2, 3].map((i) => ({ product_id: str(fd, `produk_${i}`), qty: numOrNull(fd, `qty_${i}`), gmv: numOrNull(fd, `gmvp_${i}`) })),
      files,
      ocr_fields: ocrFieldsFrom(fd, values),
    },
    submit,
  );
  revalidatePath(`/sesi/${sessionId}/laporan`);
  if (!submit) return { ok: true, message: "Draf tersimpan." };
  return {
    ok: true,
    message: `Laporan diajukan${res.terlambat ? " (ditandai terlambat)" : ""}. ${res.report.dikonfirmasi_oleh ? "Menunggu verifikasi Koordinator." : "Menunggu konfirmasi rekan bertugas, lalu verifikasi Koordinator."}`,
  };
});

export const confirmReportAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker");
  const sessionId = str(fd, "session_id");
  await confirmReport(u, await actorOf(u), sessionId);
  revalidatePath(`/sesi/${sessionId}/laporan`);
  return { ok: true, message: "Laporan dikonfirmasi." };
});

export const addEventAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker");
  const sessionId = str(fd, "session_id");
  await addEvent(u, await actorOf(u), sessionId, str(fd, "jenis"), str(fd, "product_id"));
  revalidatePath(`/sesi/${sessionId}/laporan`);
  return { ok: true, message: "Kejadian dicatat." };
});
