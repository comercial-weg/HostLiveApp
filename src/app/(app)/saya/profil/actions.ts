"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe } from "@/lib/action";
import { RuleError } from "@/lib/db";
import { saveFile } from "@/lib/storage";
import { upsertProfile } from "@/lib/domain/master";

/** Spesifikasi P1: host/OP mengunggah foto profilnya sendiri (Admin/HR tetap bisa mengganti atau menghapus). */
export const saveMyFotoAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const file = fd.get("foto");
  if (!(file instanceof File) || !file.size) throw new RuleError("Pilih file foto dulu.");
  if (!file.type.startsWith("image/")) throw new RuleError("File harus berupa gambar (JPG/PNG).");
  if (file.size > 5 * 1024 * 1024) throw new RuleError("Ukuran foto maksimal 5 MB.");
  const url = await saveFile(Buffer.from(await file.arrayBuffer()), `foto-profil-${u.id}-${file.name}`, file.type);
  await upsertProfile(u.id, { foto_profil: url }, await actorOf(u));
  revalidatePath("/saya/profil");
  return { ok: true, message: "Foto profil diperbarui." };
});
