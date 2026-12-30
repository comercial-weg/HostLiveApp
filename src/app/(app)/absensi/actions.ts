"use server";
import { revalidatePath } from "next/cache";
import { actorOf, assertCan, requireUser } from "@/lib/auth";
import { findOrThrow } from "@/lib/db";
import { canSeeBrand } from "@/lib/rbac";
import { ActionResult, safe, str } from "@/lib/action";
import { approveAttendance, approveOutOfRange, exceptEarlyLeave, recordManual, rejectLog } from "@/lib/domain/attendance";
import { saveFile } from "@/lib/storage";

async function verifier(assignmentId?: string) {
  const u = await requireUser("absensi");
  assertCan(u, "absensi", "V");
  if (assignmentId) {
    const a = await findOrThrow("session_assignments", assignmentId);
    const s = await findOrThrow("live_sessions", a.session_id);
    if (!canSeeBrand(u, s.brand_id)) throw new Error("Brand di luar akses Anda.");
  }
  return u;
}

export const approveManyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await verifier();
  const ids = fd.getAll("ids").map(String).filter(Boolean);
  if (!ids.length) return { ok: false, error: "Pilih minimal satu penugasan." };
  const r = await approveAttendance(ids, await actorOf(u), { massal: ids.length > 1 });
  revalidatePath("/absensi");
  return { ok: true, message: `${r.done} disetujui.${r.skipped ? ` ${r.skipped} dilewati (absen belum lengkap).` : ""}${r.problem ? ` ${r.problem} bermasalah tidak ikut disetujui massal; buka dan setujui satu per satu.` : ""}` };
});

export const rejectLogAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const l = await findOrThrow("attendance_logs", str(fd, "id"));
  const u = await verifier(l.assignment_id);
  await rejectLog(l.id, str(fd, "alasan"), await actorOf(u));
  revalidatePath("/absensi");
  return { ok: true, message: "Absen ditolak." };
});

export const approveOutOfRangeAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const l = await findOrThrow("attendance_logs", str(fd, "id"));
  const u = await verifier(l.assignment_id);
  await approveOutOfRange(l.id, await actorOf(u));
  revalidatePath("/absensi");
});

export const exceptEarlyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await verifier(str(fd, "assignment_id"));
  await exceptEarlyLeave(str(fd, "assignment_id"), str(fd, "alasan"), await actorOf(u));
  revalidatePath("/absensi");
  return { ok: true, message: "Pengecualian pulang awal tersimpan." };
});

export const manualAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const assignmentId = str(fd, "assignment_id");
  const u = await verifier(assignmentId);
  const file = fd.get("bukti");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Bukti pengganti wajib diunggah." };
  if (file.size > 8 * 1024 * 1024) return { ok: false, error: "Bukti maksimal 8 MB." };
  const url = await saveFile(Buffer.from(await file.arrayBuffer()), `absen_manual_${assignmentId}_${file.name}`, file.type || "image/jpeg");
  await recordManual(assignmentId, str(fd, "jenis") === "pulang" ? "pulang" : "masuk", { jam: str(fd, "jam"), alasan: str(fd, "alasan"), buktiUrl: url }, await actorOf(u));
  revalidatePath("/absensi");
  return { ok: true, message: "Absen manual tercatat (ditandai manual)." };
});
