"use server";
import { revalidatePath } from "next/cache";
import { actorOf, assertCan, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { LEAVE_RULES, acceptSwap, cancelLeave, createLeave, createSwap, decideLeave, decideSwap } from "@/lib/domain/schedule";
import { saveFile } from "@/lib/storage";

export const createLeaveAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan", "I");
  const file = fd.get("bukti");
  let bukti_url = "";
  if (file instanceof File && file.size > 0) {
    if (file.size > 5 * 1024 * 1024) return { ok: false, error: "Bukti maksimal 5 MB." };
    bukti_url = await saveFile(Buffer.from(await file.arrayBuffer()), `bukti_izin_${u.id}_${file.name}`, file.type || "application/octet-stream");
  }
  await createLeave(u.id, {
    jenis: str(fd, "jenis") as keyof typeof LEAVE_RULES,
    assignment_id: str(fd, "assignment_id") || undefined,
    tgl_mulai: str(fd, "tgl_mulai"),
    tgl_selesai: str(fd, "tgl_selesai"),
    alasan: str(fd, "alasan"),
    bukti_url,
  });
  revalidatePath("/pengajuan");
  return { ok: true, message: "Pengajuan terkirim ke Koordinator." };
});

export const cancelLeaveAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan", "I");
  await cancelLeave(str(fd, "id"), u.id);
  revalidatePath("/pengajuan");
});

export const decideLeaveAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan");
  assertCan(u, "pengajuan", "S");
  const setuju = str(fd, "keputusan") === "setuju";
  if (!setuju && fd.has("alasan") && !str(fd, "alasan")) return { ok: false, error: "Tulis alasan penolakan." };
  const res = await decideLeave(str(fd, "id"), setuju, await actorOf(u), str(fd, "alasan"));
  revalidatePath("/approval");
  revalidatePath("/pengajuan");
  return { ok: true, message: res.opened ? `${res.opened} slot dibuka dan ditawarkan ke freelance.` : "Tersimpan." };
});

export const createSwapAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan", "I");
  const target = str(fd, "target");
  const [kind, id] = target.split(":");
  if (!id) return { ok: false, error: "Pilih rekan atau sesi tujuan." };
  await createSwap(u.id, str(fd, "from_assignment_id"), kind === "a" ? { assignment_id: id } : { user_id: id });
  revalidatePath("/pengajuan");
  return { ok: true, message: "Permintaan tukar shift dikirim ke rekan." };
});

export const acceptSwapAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan", "I");
  await acceptSwap(str(fd, "id"), u.id);
  revalidatePath("/pengajuan");
});

export const decideSwapAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan");
  assertCan(u, "pengajuan", "S");
  const setuju = str(fd, "keputusan") === "setuju";
  if (!setuju && fd.has("alasan") && !str(fd, "alasan")) return { ok: false, error: "Tulis alasan penolakan." };
  await decideSwap(str(fd, "id"), setuju, await actorOf(u), str(fd, "alasan"));
  revalidatePath("/approval");
  revalidatePath("/pengajuan");
  return { ok: true, message: "Tersimpan." };
});
