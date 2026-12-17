"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { ActionResult, safe, str } from "@/lib/action";
import { saveFile } from "@/lib/storage";
import { confirmItems, markObjected } from "@/lib/domain/payment";
import { createAdjustment } from "@/lib/domain/adjustment";

export const confirmAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const ids = str(fd, "item_ids").split(",").filter(Boolean);
  await confirmItems(u, ids, await actorOf(u));
  revalidatePath("/saya/fee");
  return { ok: true, message: "Terima kasih, rincian sudah dikonfirmasi." };
});

/** Keberatan per sesi → catatan M9 jenis keberatan. */
export const objectAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const assignmentId = str(fd, "assignment_id");
  const alasan = str(fd, "alasan");
  if (!alasan) return { ok: false, error: "Tuliskan alasan keberatan" };
  const asg = (await all("session_assignments")).find((a) => a.id === assignmentId);
  if (!asg || asg.user_id !== u.id) return { ok: false, error: "Sesi tidak ditemukan" };
  const actor = await actorOf(u);
  const adj = await createAdjustment(u, { jenis: "keberatan", user_id: u.id, assignment_id: assignmentId, alasan }, actor);
  const items = (await all("payment_items", { fresh: true })).filter((i) => i.assignment_id === assignmentId && i.user_id === u.id && !i.batal && !i.request_id);
  await markObjected(items.map((i) => i.id), actor);
  revalidatePath("/saya/fee");
  return { ok: true, message: `Keberatan tercatat sebagai ${adj.nomor}. Koordinator akan meninjau.` };
});

export const rekeningAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const file = fd.get("bukti");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Unggah foto buku tabungan atau m-banking atas nama sendiri" };
  if (file.size > 8 * 1024 * 1024) return { ok: false, error: "File maksimal 8 MB" };
  const url = await saveFile(Buffer.from(await file.arrayBuffer()), `rekening-${u.id}-${file.name}`, file.type || "application/octet-stream");
  const adj = await createAdjustment(
    u,
    {
      jenis: "ubah_rekening",
      user_id: u.id,
      alasan: str(fd, "alasan") || "Perubahan rekening",
      bukti_url: url,
      data: { rekening: { bank: str(fd, "bank"), no_rekening: str(fd, "no_rekening"), nama_rekening: str(fd, "nama_rekening") } },
    },
    await actorOf(u),
  );
  revalidatePath("/saya/fee");
  return { ok: true, message: `Permintaan ${adj.nomor} terkirim. Rekening berubah setelah disetujui.` };
});
