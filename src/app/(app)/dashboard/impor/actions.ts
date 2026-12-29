"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { PESAN_SIBUK, str } from "@/lib/action";
import { isQuotaError } from "@/lib/db/driver";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { applyImport, previewImport, type ImportPreview } from "@/lib/domain/seller-import";
import { saveFile } from "@/lib/storage";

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
  const preview = await previewImport(buf, file.name, platformId, brandId);
  if (!preview.rows.length) return { ok: false, error: "File tidak berisi baris data di bawah header." };
  if (str(fd, "mode") !== "terapkan") return { ok: true, preview };
  const url = await saveFile(buf, `seller-center-${file.name}`, file.type || "application/octet-stream");
  const r = await applyImport(preview, url, file.name, await actorOf(u));
  revalidatePath("/dashboard", "layout");
  revalidatePath("/leaderboard");
  revalidatePath("/tracker");
  return {
    ok: true,
    applied: true,
    preview,
    message: `Diterapkan: ${r.diperbarui} laporan diperbarui ke angka file, ${r.dibuat} laporan dibuat dari file, ${r.valid} sudah sama.${r.gagal ? ` ${r.gagal} baris tidak diterapkan (tidak cocok/ganda/tidak terbaca).` : ""}`,
  };
}
