"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import { saveFile } from "@/lib/storage";
import { submitPaydayClaim } from "@/lib/domain/payday-claim";

export const paydayClaimAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("adjustment", "I");
  let bukti_url = "";
  const file = fd.get("bukti");
  if (file instanceof File && file.size) {
    if (file.size > 8 * 1024 * 1024) return { ok: false, error: "File bukti maksimal 8 MB" };
    bukti_url = await saveFile(Buffer.from(await file.arrayBuffer()), `bukti-lembur-${file.name}`, file.type || "application/octet-stream");
  }
  const jenis = str(fd, "jenis") === "transport_payday" ? "transport_payday" : "lembur_payday";
  const adj = await submitPaydayClaim(u, { assignment_id: str(fd, "assignment_id"), jenis, jam: numOrNull(fd, "jam"), alasan: str(fd, "alasan"), bukti_url }, await actorOf(u));
  revalidatePath("/pengajuan/payday");
  revalidatePath("/penyesuaian");
  return { ok: true, message: `Pengajuan ${adj.nomor} terkirim ke Koordinator.` };
});
