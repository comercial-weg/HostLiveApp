"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, bool, numOrNull, safe, str } from "@/lib/action";
import { remindMissing, requestScreenshot, returnReport, saveReconciliation, verifyReports, isTrackerVerifier } from "@/lib/domain/tracker";

export const verifyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker", "V");
  const ids = fd.getAll("report_id").map(String).filter(Boolean);
  if (!ids.length) return { ok: false, error: "Pilih minimal satu laporan." };
  const override = bool(fd, "override");
  const { done, skipped } = await verifyReports(u, await actorOf(u), ids, override);
  revalidatePath("/tracker");
  return {
    ok: true,
    message: `${done.length} laporan diverifikasi.${skipped.length ? ` ${skipped.length} dilewati (belum dikonfirmasi rekan bertugas atau bukan status diajukan).` : ""}`,
  };
});

export const returnAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker", "V");
  await returnReport(u, await actorOf(u), str(fd, "report_id"), str(fd, "catatan"), bool(fd, "minta_screenshot"));
  revalidatePath("/tracker");
  return { ok: true, message: "Laporan dikembalikan dengan catatan." };
});

export const requestScreenshotAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker", "V");
  await requestScreenshot(u, await actorOf(u), str(fd, "report_id"));
  revalidatePath("/tracker");
  return { ok: true, message: "Screenshot diminta." };
});

export const remindAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker");
  if (!isTrackerVerifier(u)) return { ok: false, error: "Hanya Koordinator." };
  const ids = fd.getAll("session_id").map(String).filter(Boolean);
  await remindMissing(ids);
  return { ok: true, message: `Pengingat dikirim untuk ${ids.length} sesi.` };
});

export const reconcileAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("tracker", "V");
  const gmv = numOrNull(fd, "gmv_seller_center");
  if (!str(fd, "tanggal") || !str(fd, "brand_id") || !str(fd, "platform_id") || gmv === null) {
    return { ok: false, error: "Tanggal, brand, platform, dan GMV Seller Center wajib diisi." };
  }
  const row = await saveReconciliation(u, await actorOf(u), { tanggal: str(fd, "tanggal"), brand_id: str(fd, "brand_id"), platform_id: str(fd, "platform_id"), gmv_seller_center: gmv });
  revalidatePath("/tracker");
  return { ok: true, message: row.status === "cocok" ? "Cocok (selisih ≤ 5%)." : "Selisih di atas 5% — tercatat sebagai temuan." };
});
