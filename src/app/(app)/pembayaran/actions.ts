"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { saveFile } from "@/lib/storage";
import { WET_FILE_MAX, WET_FILE_TYPES, advancePeriod, approveWetSignature, canFinance, computePeriod, createPeriod, decideRequest, markPaid, returnRequest, submitPeriod } from "@/lib/domain/payment";

export const createPeriodAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const p = await createPeriod(u, { jenis: str(fd, "jenis"), tgl_mulai: str(fd, "tgl_mulai"), tgl_selesai: str(fd, "tgl_selesai") }, await actorOf(u));
  return { ok: true, redirect: `/pembayaran/${p.id}` };
});

export const computeAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const r = await computePeriod(u, str(fd, "period_id"), await actorOf(u));
  revalidatePath(`/pembayaran/${str(fd, "period_id")}`);
  const lines = [`${r.created} item dibuat, ${r.cancelled} item lama dibatalkan.`];
  if (r.missing.length) lines.push(`Tarif belum ada: ${r.missing.join("; ")}`);
  if (r.skipped.length) lines.push(`Dilewati (sudah dibayar): ${r.skipped.slice(0, 10).join("; ")}`);
  return { ok: true, message: lines.join("\n") };
});

export const advanceAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await advancePeriod(u, str(fd, "period_id"), str(fd, "to") as "menunggu_konfirmasi" | "direview" | "ditutup", await actorOf(u));
  revalidatePath(`/pembayaran/${str(fd, "period_id")}`);
  return { ok: true, message: "Status periode diperbarui." };
});

export const submitAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const reqs = await submitPeriod(u, str(fd, "period_id"), await actorOf(u));
  revalidatePath(`/pembayaran/${str(fd, "period_id")}`);
  return { ok: true, message: `${reqs.length} pengajuan dibuat: ${reqs.map((r) => r.nomor_dokumen + (r.revisi ? ` rev.${r.revisi}` : "")).join(", ")}` };
});

export const decideAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await decideRequest(u, str(fd, "request_id"), str(fd, "keputusan") === "tolak" ? "tolak" : "setuju", str(fd, "catatan"), await actorOf(u));
  revalidatePath("/pembayaran", "layout");
  return { ok: true, message: "Keputusan tersimpan." };
});

/** FN3: Finance mengembalikan pengajuan ke koordinator dengan catatan. */
export const returnAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await returnRequest(u, str(fd, "request_id"), str(fd, "catatan"), await actorOf(u));
  revalidatePath("/pembayaran", "layout");
  return { ok: true, message: "Pengajuan dikembalikan ke koordinator." };
});

export const paidAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!canFinance(u)) return { ok: false, error: "Hanya Finance yang mencatat pembayaran." };
  const file = fd.get("bukti");
  let url = "";
  if (file instanceof File && file.size) {
    if (file.size > 8 * 1024 * 1024) return { ok: false, error: "File maksimal 8 MB" };
    url = await saveFile(Buffer.from(await file.arrayBuffer()), `bukti-transfer-${str(fd, "request_id")}-${file.name}`, file.type || "application/octet-stream");
  }
  await markPaid(u, str(fd, "request_id"), { file_url: url, tanggal_bayar: str(fd, "tanggal_bayar") }, await actorOf(u));
  revalidatePath("/pembayaran", "layout");
  return { ok: true, message: "Pembayaran tercatat." };
});

/** Revisi poin 5: unggah form bertanda tangan basah → semua penandatangan yang menunggu tercatat setuju. */
export const wetApprovalAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const requestId = str(fd, "request_id");
  const file = fd.get("berkas");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Unggah hasil scan/foto form yang sudah ditandatangani" };
  if (file.size > WET_FILE_MAX) return { ok: false, error: "File maksimal 8 MB" };
  if (!WET_FILE_TYPES.includes(file.type)) return { ok: false, error: "Format file harus gambar (JPG/PNG/WEBP/HEIC) atau PDF" };
  const tanggal: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("tgl_") && typeof v === "string") tanggal[k.slice(4)] = v;
  const r = await approveWetSignature(
    u,
    requestId,
    {
      tanggal,
      tanggalSemua: str(fd, "tanggal_semua"),
      saveFile: async () => saveFile(Buffer.from(await file.arrayBuffer()), `ttd-basah-${requestId}-${file.name}`, file.type),
    },
    await actorOf(u),
  );
  revalidatePath("/pembayaran", "layout");
  return { ok: true, message: `Form bertanda tangan basah tersimpan; ${r.approved} penandatangan tercatat setuju.` };
});
