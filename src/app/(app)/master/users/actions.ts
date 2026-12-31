"use server";
import { revalidatePath } from "next/cache";
import { encrypt } from "@/lib/crypto";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import { addTier, removeTier, saveContract, saveUser, upsertProfile } from "@/lib/domain/master";
import { RoleCode, can, hasRole } from "@/lib/rbac";
import { RuleError } from "@/lib/db";
import { saveFile } from "@/lib/storage";

export const saveUserAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const id = str(fd, "_id") || null;
  const roles = fd.getAll("roles").map(String) as RoleCode[];
  const isWorker = roles.some((r) => /^(host|op)_/.test(r));
  const hasProfile = isWorker || str(fd, "p_jenis") !== "";
  const user = await saveUser(
    u,
    id,
    {
      nama_lengkap: str(fd, "nama_lengkap"),
      nama_panggilan: str(fd, "nama_panggilan"),
      no_wa: str(fd, "no_wa"),
      email: str(fd, "email"),
      password: str(fd, "password"),
      status: str(fd, "status") || "aktif",
      roles,
      brands: fd.getAll("brand").map(String),
      jadwalBrands: fd.getAll("jadwal_brand").map(String),
      profile: hasProfile
        ? {
            jenis: str(fd, "p_jenis") || (roles.some((r) => r.startsWith("op_")) && !roles.some((r) => r.startsWith("host_")) ? "op" : "host"),
            status_kerja: str(fd, "p_status_kerja") || (roles.some((r) => r.endsWith("_inhouse")) ? "inhouse" : "freelance"),
            jenis_kelamin: str(fd, "p_jenis_kelamin"),
            tanggal_lahir: str(fd, "p_tanggal_lahir"),
            domisili: str(fd, "p_domisili"),
            bank: str(fd, "p_bank"),
            no_rekening: encrypt(str(fd, "p_no_rekening")),
            nama_rekening: str(fd, "p_nama_rekening"),
            npwp: encrypt(str(fd, "p_npwp")),
            kontak_darurat: str(fd, "p_kontak_darurat"),
            batas_jam_mingguan: numOrNull(fd, "p_batas_jam_mingguan"),
          }
        : null,
    },
    await actorOf(u),
  );
  revalidatePath("/master/users");
  revalidatePath(`/master/users/${user.id}`);
  return { ok: true, message: "Akun disimpan.", redirect: id ? undefined : `/master/users/${user.id}` };
});

export const saveContractAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const userId = str(fd, "user_id");
  // Cek hak akses dulu supaya file tidak tersimpan untuk pengguna yang tidak berhak.
  if (!can(u, "master", "K") && !hasRole(u, "hr")) throw new RuleError("Hanya Super Admin atau HR yang bisa mengelola kontrak.");
  // Spesifikasi HR2: file kontrak (PDF/foto) disimpan bersama kontraknya.
  const file = fd.get("file_kontrak");
  let file_pdf: string | undefined;
  if (file instanceof File && file.size) {
    if (file.size > 10 * 1024 * 1024) throw new RuleError("File kontrak maksimal 10 MB.");
    if (!/pdf|image\//.test(file.type)) throw new RuleError("File kontrak harus PDF atau gambar.");
    file_pdf = await saveFile(Buffer.from(await file.arrayBuffer()), `kontrak-${userId}-${file.name}`, file.type);
  }
  await saveContract(
    u,
    userId,
    str(fd, "_id") || null,
    {
      jenis: str(fd, "jenis"),
      brand_ids: fd.getAll("brand_ids").map(String),
      tarif_awal: numOrNull(fd, "tarif_awal"),
      mulai: str(fd, "mulai"),
      selesai: str(fd, "selesai"),
      status: str(fd, "status") || "aktif",
      ditandatangani_at: str(fd, "ditandatangani") ? new Date(str(fd, "ditandatangani") + "T00:00:00+07:00").toISOString() : "",
      ...(file_pdf ? { file_pdf } : {}),
    },
    await actorOf(u),
  );
  revalidatePath(`/master/users/${userId}`);
  return { ok: true, message: "Kontrak disimpan." };
});

export const addTierAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const userId = str(fd, "user_id");
  await addTier(u, userId, { tier: str(fd, "tier"), berlaku_mulai: str(fd, "berlaku_mulai"), catatan: str(fd, "catatan") }, await actorOf(u));
  revalidatePath(`/master/users/${userId}`);
  return { ok: true, message: "Tier fee disimpan. Fee sesi sejak tanggal berlaku memakai tier ini." };
});

export const removeTierAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await removeTier(u, str(fd, "id"), await actorOf(u));
  revalidatePath(`/master/users/${str(fd, "user_id")}`);
  return { ok: true, message: "Tier dihapus dari riwayat." };
});

/** Revisi #14/#18: foto profil (proper) untuk detail host/OP. */
export const saveFotoAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!can(u, "master", "K") && !hasRole(u, "hr")) throw new RuleError("Hanya Super Admin atau HR yang bisa mengganti foto profil.");
  const userId = str(fd, "user_id");
  if (str(fd, "hapus") === "1") {
    await upsertProfile(userId, { foto_profil: "" }, await actorOf(u));
    revalidatePath(`/master/users/${userId}`);
    return { ok: true, message: "Foto profil dihapus." };
  }
  const file = fd.get("foto");
  if (!(file instanceof File) || !file.size) throw new RuleError("Pilih file foto dulu.");
  if (!file.type.startsWith("image/")) throw new RuleError("File harus berupa gambar (JPG/PNG).");
  if (file.size > 5 * 1024 * 1024) throw new RuleError("Ukuran foto maksimal 5 MB.");
  const url = await saveFile(Buffer.from(await file.arrayBuffer()), `foto-profil-${userId}-${file.name}`, file.type);
  await upsertProfile(userId, { foto_profil: url }, await actorOf(u));
  revalidatePath(`/master/users/${userId}`);
  return { ok: true, message: "Foto profil disimpan." };
});
