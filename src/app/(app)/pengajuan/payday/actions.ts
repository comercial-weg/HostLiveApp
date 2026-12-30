"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { submitPaydayClaim } from "@/lib/domain/payday-claim";

export const paydayClaimAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("adjustment", "I");
  const adj = await submitPaydayClaim(u, { tanggal: str(fd, "tanggal"), alasan: str(fd, "alasan") }, await actorOf(u));
  revalidatePath("/pengajuan/payday");
  revalidatePath("/penyesuaian");
  return { ok: true, message: `Pengajuan ${adj.nomor} terkirim ke Koordinator.` };
});
