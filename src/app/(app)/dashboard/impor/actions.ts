"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { PESAN_SIBUK, str } from "@/lib/action";
import { isQuotaError } from "@/lib/db/driver";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { applyImport, previewImport, type ImportPreview } from "@/lib/domain/seller-import";
import { saveFile } from "@/lib/storage";
import { createHash } from "node:crypto";
import { all } from "@/lib/db";
import { fmtDateTime } from "@/lib/time";

export type SellerImportState = { ok: boolean; error?: string; message?: string; preview?: ImportPreview; applied?: boolean } | null;

export async function sellerImportAction(_p: SellerImportState, fd: FormData): Promise<SellerImportState> {
  try {
    return await run(fd);
  } catch (e) {
    if (isQuotaError(e)) return { ok: false, error: PESAN_SIBUK };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function run(fd: FormData): Promise<SellerImportState> {
  const u = await requireUser("dashboard");
  if (!hasRole(u, "super_admin", "koordinator", "manager")) return { ok: false, error: "Hanya Super Admin, Koordinator, atau Manager yang bisa mengimpor." };
  const brandId = str(fd, "brand_id");
  const platformId = str(fd, "platform_id");
  if (!brandId || !platformId) return { ok: false, error: "Pilih brand dan platform." };
  if (!canSeeBrand(u, brandId)) return { ok: false, error: "Brand ini di luar lingkup Anda." };
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Pilih file export (.xlsx atau .csv)." };
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "File terlalu besar (maks 10 MB)." };
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return { ok: false, error: "Format file harus .xlsx, .xls, atau .csv." };
  const buf = Buffer.from(await file.arrayBuffer());
  // Spesifikasi U9: file yang isinya sama persis dilewati walaupun namanya berbeda (mis. "(1)" atau "_1").
  const hash = createHash("sha256").update(buf).digest("hex");
  // Hanya dianggap ganda bila file yang sama untuk brand + platform yang sama sudah benar-benar diterapkan
  // (bukan salah pilih brand atau baris yang dulu ditolak karena minggu dikunci).
  const dup = (await all("data_imports", { fresh: true })).find((i) => {
    const ring = (i.catatan_error as { ringkasan?: Record<string, number> } | null)?.ringkasan ?? {};
    return !i.deleted_at && i.hash_isi === hash && i.brand_id === brandId && i.platform_id === platformId && (i.baris_berhasil ?? 0) > 0 && !(ring.terkunci > 0) && !(ring.tidak_cocok > 0 && (i.baris_berhasil ?? 0) === 0);
  });
  if (dup) return { ok: false, error: `File ini isinya sama persis dengan file yang sudah diimpor ${fmtDateTime(dup.created_at)}; dilewati. Unggah file yang lebih baru bila angkanya sudah berubah.` };
  const preview = await previewImport(buf, file.name, platformId, brandId);
  if (!preview.rows.length) return { ok: false, error: "File tidak berisi baris data di bawah header." };
  if (str(fd, "mode") !== "terapkan") return { ok: true, preview };
  const url = await saveFile(buf, `seller-center-${file.name}`, file.type || "application/octet-stream");
  const r = await applyImport(preview, url, file.name, await actorOf(u), { hash, brand_id: brandId, platform_id: platformId });
  revalidatePath("/dashboard", "layout");
  revalidatePath("/leaderboard");
  revalidatePath("/tracker");
  return {
    ok: true,
    applied: true,
    preview,
    message: `Diterapkan: ${r.diperbarui} laporan diperbarui ke angka file, ${r.dibuat} laporan dibuat dari file, ${r.valid} sudah sama.${r.selisihBesar ? ` ${r.selisihBesar} sesi selisih di atas 1% perlu dicek di Status data.` : ""}${r.gagal ? ` ${r.gagal} baris tidak diterapkan (tidak cocok/ganda/tidak terbaca/minggu dikunci).` : ""}`,
  };
}
