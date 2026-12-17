"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { findOrThrow } from "@/lib/db";
import { AttendanceInput, AttendanceResult, CaptureToken, Jenis, issueCaptureToken, recordAttendance } from "@/lib/domain/attendance";

/** Kode sekali pakai + waktu server untuk ditempel di watermark foto. */
export async function captureTokenAction(assignmentId: string, jenis: Jenis): Promise<CaptureToken> {
  const u = await requireUser("absensi", "I");
  const a = await findOrThrow("session_assignments", assignmentId);
  if (a.user_id !== u.id) throw new Error("Absen hanya untuk sesi milik Anda.");
  return issueCaptureToken(assignmentId, jenis);
}

export async function submitAttendanceAction(
  assignmentId: string,
  jenis: Jenis,
  input: AttendanceInput,
): Promise<AttendanceResult | { ok: false; error: string }> {
  const u = await requireUser("absensi", "I");
  try {
    const r = await recordAttendance(assignmentId, u.id, jenis, input);
    revalidatePath("/sesi");
    return r;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
