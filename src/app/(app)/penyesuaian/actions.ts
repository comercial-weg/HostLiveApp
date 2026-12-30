"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import { saveFile } from "@/lib/storage";
import { hasRole, isHostOrOp } from "@/lib/rbac";
import { AdjData, JENIS_ADJ, JenisAdj, KOREKSI_FIELDS, createAdjustment, decideAdjustment, reverseAdjustment, withdrawAdjustment } from "@/lib/domain/adjustment";

export const createAdjAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("adjustment");
  const jenis = str(fd, "jenis") as JenisAdj;
  if (!JENIS_ADJ[jenis]) return { ok: false, error: "Pilih jenis catatan" };
  if (!hasRole(u, "super_admin", "manager", "koordinator", "brand_approval") && !isHostOrOp(u)) return { ok: false, error: "Peran Anda hanya bisa melihat catatan manual." };
  let bukti_url = "";
  const file = fd.get("bukti");
  if (file instanceof File && file.size) {
    if (file.size > 8 * 1024 * 1024) return { ok: false, error: "File bukti maksimal 8 MB" };
    bukti_url = await saveFile(Buffer.from(await file.arrayBuffer()), `bukti-adj-${file.name}`, file.type || "application/octet-stream");
  }
  const data: AdjData = { brand_id: str(fd, "brand_id") || undefined, tanggal: str(fd, "tanggal") || undefined };
  if (jenis === "koreksi_tracker") {
    const perubahan: Record<string, number> = {};
    for (let i = 0; i < 4; i++) {
      const f = str(fd, `field_${i}`);
      const v = numOrNull(fd, `value_${i}`);
      if (f && v !== null && (KOREKSI_FIELDS as readonly string[]).includes(f)) perubahan[f] = v;
    }
    data.perubahan = perubahan;
  }
  const adj = await createAdjustment(
    u,
    {
      jenis,
      user_id: str(fd, "user_id") || u.id,
      assignment_id: str(fd, "assignment_id"),
      report_id: str(fd, "report_id"),
      period_id: str(fd, "period_id"),
      nilai_jam: numOrNull(fd, "nilai_jam"),
      nilai_rupiah: numOrNull(fd, "nilai_rupiah"),
      alasan: str(fd, "alasan"),
      bukti_url,
      data,
    },
    await actorOf(u),
  );
  revalidatePath("/penyesuaian");
  return { ok: true, redirect: `/penyesuaian/${adj.id}` };
});

export const decideAdjAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("adjustment");
  const k = str(fd, "keputusan") === "ditolak" ? "ditolak" : "disetujui";
  await decideAdjustment(u, str(fd, "id"), k, str(fd, "catatan"), await actorOf(u));
  revalidatePath(`/penyesuaian/${str(fd, "id")}`);
  revalidatePath("/approval");
  return { ok: true, message: k === "disetujui" ? "Catatan disetujui." : "Catatan ditolak." };
});

export const withdrawAdjAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("adjustment");
  await withdrawAdjustment(u, str(fd, "id"), await actorOf(u));
  revalidatePath(`/penyesuaian/${str(fd, "id")}`);
  return { ok: true, message: "Catatan ditarik." };
});

export const reverseAdjAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("adjustment");
  const alasan = str(fd, "alasan");
  if (!alasan) return { ok: false, error: "Isi alasan pembatalan" };
  const r = await reverseAdjustment(u, str(fd, "id"), alasan, await actorOf(u));
  return { ok: true, redirect: `/penyesuaian/${r.id}` };
});
