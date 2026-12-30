"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import { RuleError, find, insert, softDelete, update } from "@/lib/db";
import { KOMPONEN_OPERASIONAL, canEditRoasCosts, canSeeGaji, canSeeRoas, parseItemTambahan } from "@/lib/domain/roas";
import { getSettings, setSetting } from "@/lib/settings";
import { hasRole } from "@/lib/rbac";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Bagian 4.7: pilihan centang tersimpan per pengguna. */
export async function saveRoasPilihanAction(kode: string[]) {
  const u = await requireUser();
  if (!canSeeRoas(u)) return;
  const clean = kode.filter((k) => /^[a-z0-9_]{1,40}$/.test(k)).slice(0, 40);
  await update("users", u.id, { roas_pilihan: JSON.stringify(clean) }, await actorOf(u), "pilihan roas");
}

async function editor() {
  const u = await requireUser();
  if (!canEditRoasCosts(u)) throw new RuleError("Hanya Koordinator, Manager, Finance, atau Super Admin yang mengisi biaya ROAS.");
  return u;
}

export const addOperasionalAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await editor();
  const studio = str(fd, "studio_id");
  const bulan = str(fd, "bulan");
  if (!studio) throw new RuleError("Pilih studio.");
  if (!/^\d{4}-\d{2}$/.test(bulan)) throw new RuleError("Pilih bulan.");
  const actor = await actorOf(u);
  let n = 0;
  for (const kode of Object.keys(KOMPONEN_OPERASIONAL)) {
    const v = numOrNull(fd, kode);
    if (v === null) continue;
    if (v < 0) throw new RuleError("Nominal tidak boleh negatif.");
    await insert("roas_costs", { jenis: "operasional", kode, brand_id: "", platform_id: "", studio_id: studio, mulai: `${bulan}-01`, selesai: "", nominal: v, keterangan: str(fd, "keterangan") }, actor);
    n++;
  }
  if (!n) throw new RuleError("Isi minimal satu komponen biaya.");
  revalidatePath("/roas", "layout");
  return { ok: true, message: `${n} biaya operasional disimpan.` };
});

/** Iklan, diskon (info), atau item tambahan untuk rentang tanggal. */
export const addBiayaAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await editor();
  const jenis = str(fd, "jenis");
  if (!["iklan", "diskon", "tambahan"].includes(jenis)) throw new RuleError("Jenis biaya tidak dikenal.");
  const kode = jenis === "tambahan" ? str(fd, "kode") : "";
  if (jenis === "tambahan") {
    const items = parseItemTambahan((await getSettings()).roas_item_tambahan);
    if (!items.some((i) => i.kode === kode)) throw new RuleError("Pilih item biaya tambahan.");
  }
  const mulai = str(fd, "mulai");
  const selesai = str(fd, "selesai") || mulai;
  if (!DATE.test(mulai) || !DATE.test(selesai) || selesai < mulai) throw new RuleError("Isi tanggal mulai dan selesai yang benar.");
  const nominal = numOrNull(fd, "nominal");
  if (nominal === null || nominal < 0) throw new RuleError("Isi nominal.");
  await insert("roas_costs", { jenis, kode, brand_id: str(fd, "brand_id"), platform_id: str(fd, "platform_id"), studio_id: str(fd, "studio_id"), mulai, selesai, nominal, keterangan: str(fd, "keterangan") }, await actorOf(u));
  revalidatePath("/roas", "layout");
  return { ok: true, message: "Biaya disimpan." };
});

export const deleteBiayaAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await editor();
  const row = await find("roas_costs", str(fd, "id"));
  if (!row) throw new RuleError("Data tidak ditemukan.");
  await softDelete("roas_costs", row.id, await actorOf(u));
  revalidatePath("/roas", "layout");
  return { ok: true, message: "Dihapus." };
});

/** Koordinator atau Admin menambah item biaya baru dan mengubah tarif lembur tanpa ubah kode. */
export const addItemTambahanAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "koordinator")) throw new RuleError("Hanya Koordinator atau Admin yang menambah item biaya.");
  const label = str(fd, "label");
  if (label.length < 2 || label.length > 60) throw new RuleError("Isi nama item (2–60 karakter).");
  const items = parseItemTambahan((await getSettings()).roas_item_tambahan);
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "item";
  let kode = base;
  for (let i = 2; items.some((x) => x.kode === kode); i++) kode = `${base}_${i}`;
  items.push({ kode, label, awal: str(fd, "awal") === "1" });
  await setSetting("roas_item_tambahan", JSON.stringify(items), await actorOf(u));
  revalidatePath("/roas", "layout");
  return { ok: true, message: `Item "${label}" ditambahkan.` };
});

export const removeItemTambahanAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "koordinator")) throw new RuleError("Hanya Koordinator atau Admin yang mengubah item biaya.");
  const items = parseItemTambahan((await getSettings()).roas_item_tambahan).filter((x) => x.kode !== str(fd, "kode"));
  await setSetting("roas_item_tambahan", JSON.stringify(items), await actorOf(u));
  revalidatePath("/roas", "layout");
  return { ok: true, message: "Item dihapus dari daftar. Data biaya yang sudah diisi tetap tersimpan." };
});

export const saveTarifLemburAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "koordinator")) throw new RuleError("Hanya Koordinator atau Admin yang mengubah tarif lembur.");
  const v = numOrNull(fd, "tarif");
  if (v === null || v < 0 || v > 10_000_000) throw new RuleError("Isi tarif per jam yang benar.");
  await setSetting("tarif_lembur_estimasi", String(Math.round(v)), await actorOf(u));
  revalidatePath("/roas", "layout");
  return { ok: true, message: "Tarif lembur disimpan." };
});

/** Gaji bulanan host karyawan — rahasia (bagian 6). */
export const saveGajiAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const me = await find("users", u.id);
  if (!hasRole(u, "super_admin", "finance", "hr") && !canSeeGaji(u, await getSettings(), me ?? undefined)) throw new RuleError("Hanya Finance atau HR yang mengisi gaji.");
  const userId = str(fd, "user_id");
  const gaji = numOrNull(fd, "gaji_bulanan");
  const mulai = str(fd, "berlaku_mulai");
  if (!userId) throw new RuleError("Pilih host.");
  if (gaji === null || gaji <= 0) throw new RuleError("Isi gaji bulanan.");
  if (!DATE.test(mulai)) throw new RuleError("Isi tanggal mulai berlaku.");
  await insert("worker_salaries", { user_id: userId, gaji_bulanan: Math.round(gaji), berlaku_mulai: mulai, catatan: str(fd, "catatan") }, await actorOf(u));
  revalidatePath("/hr/gaji");
  revalidatePath("/roas");
  return { ok: true, message: "Gaji disimpan." };
});

export const deleteGajiAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "finance", "hr")) throw new RuleError("Hanya Finance atau HR yang menghapus data gaji.");
  await softDelete("worker_salaries", str(fd, "id"), await actorOf(u));
  revalidatePath("/hr/gaji");
  return { ok: true, message: "Data gaji dihapus." };
});
