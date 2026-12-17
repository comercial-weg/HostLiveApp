"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { saveChecklist } from "@/lib/domain/tracker";

export const saveChecklistAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const sessionId = str(fd, "session_id");
  const jenis = str(fd, "jenis") === "serah_terima" ? "serah_terima" : "pra_live";
  const row = await saveChecklist(u, await actorOf(u), {
    sessionId,
    jenis,
    checked: fd.getAll("item").map(String),
    kendala: str(fd, "kendala"),
  });
  revalidatePath(`/sesi/${sessionId}/checklist`);
  return {
    ok: true,
    message: row.status === "lengkap" ? "Checklist lengkap tersimpan." : "Checklist tersimpan. Kendala sudah dikirim ke Koordinator.",
  };
});
