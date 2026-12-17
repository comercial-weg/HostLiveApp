"use server";
import { revalidatePath } from "next/cache";
import { encrypt } from "@/lib/crypto";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import { saveContract, saveUser } from "@/lib/domain/master";
import { RoleCode } from "@/lib/rbac";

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
    },
    await actorOf(u),
  );
  revalidatePath(`/master/users/${userId}`);
  return { ok: true, message: "Kontrak disimpan." };
});
