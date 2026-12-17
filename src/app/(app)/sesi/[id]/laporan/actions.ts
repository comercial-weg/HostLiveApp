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

export const saveReportAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker");
  const sessionId = str(fd, "session_id");
  const submit = str(fd, "submit") === "1";
  const values = Object.fromEntries(REPORT_FIELDS.map((f) => [f.key, numOrNull(fd, f.key)]));
  const files = fd.getAll("screenshot").filter((f): f is File => typeof f === "object" && "size" in f && f.size > 0);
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
