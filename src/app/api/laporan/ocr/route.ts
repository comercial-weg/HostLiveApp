import { currentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { where } from "@/lib/db";
import { sessionAccess } from "@/lib/domain/tracker";
import { OCR_MAX_BYTES, OCR_MAX_FILES, OCR_MEDIA_TYPES, OcrError, ocrEnabled, readDashboardImages } from "@/lib/ocr";
import { MASALAH_FOTO, normalizeOcr } from "@/lib/ocr-parse";

// Baca foto dashboard bisa makan waktu puluhan detik.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const fail = (error: string, status = 400) => Response.json({ ok: false, error }, { status });

/** Revisi #7: baca angka laporan sesi dari 1–3 foto dashboard live. Hasil = draf. */
export async function POST(req: Request) {
  const u = await currentUser();
  if (!u || !can(u, "tracker", "L")) return fail("Sesi login berakhir. Muat ulang halaman.", 401);
  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return fail("Unggahan tidak valid.");
  }
  const sessionId = String(fd.get("session_id") ?? "");
  let access;
  try {
    access = await sessionAccess(u, sessionId);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e), 403);
  }
  if (!access.canFill) return fail("Hanya yang bertugas di sesi ini yang bisa mengisi laporan.", 403);
  if (!ocrEnabled()) return fail("Baca otomatis belum aktif (ANTHROPIC_API_KEY belum diisi). Silakan isi manual.", 503);

  const files = fd.getAll("foto").filter((f): f is File => typeof f === "object" && "size" in f && f.size > 0);
  if (!files.length) return fail("Pilih minimal 1 foto dashboard.");
  if (files.length > OCR_MAX_FILES) return fail(`Maksimal ${OCR_MAX_FILES} foto sekali baca.`);
  for (const f of files) {
    if (!(OCR_MEDIA_TYPES as readonly string[]).includes(f.type)) return fail(`Format ${f.name || "foto"} tidak didukung (pakai JPG/PNG/WebP). Silakan isi manual.`);
    if (f.size > OCR_MAX_BYTES) return fail(`Ukuran ${f.name || "foto"} lebih dari 5 MB. Perkecil foto atau isi manual.`);
  }

  try {
    const images = await Promise.all(files.map(async (f) => ({ data: Buffer.from(await f.arrayBuffer()), mediaType: f.type })));
    const raw = await readDashboardImages(images);
    // Poin 11.3: foto buram/terpotong/tertutup ditolak dengan pesan jelas dan permintaan unggah ulang.
    const masalah = [...new Set(raw.masalah_foto ?? [])];
    if (masalah.length) {
      return fail(`Foto perlu diunggah ulang: ${masalah.map((m) => MASALAH_FOTO[m]).join("; ")}. Ambil screenshot halaman dashboard sesi (layar penuh, lurus, tanpa pop-up), lalu coba lagi. Bisa juga isi manual.`, 422);
    }
    if (raw.ada_ringkasan === false) {
      return fail("Foto ringkasan angka utama sesi belum ada. Unggah screenshot ringkasan dashboard sesi (Shopee: Ringkasan Data Live; TikTok: LIVE Dashboard).", 422);
    }
    const catalog = await where("products", (p) => p.brand_id === access.session.brand_id && p.aktif !== false);
    const result = normalizeOcr(raw, catalog.map((p) => ({ id: p.id, nama: p.nama, sku: p.sku })));
    if (!Object.keys(result.values).length && !result.produk.length) {
      return fail("Tidak ada angka yang terbaca dari foto. Pastikan foto jelas dan tidak terpotong, atau isi manual.", 422);
    }
    const peringatan = raw.ada_daftar_produk === false ? "Foto daftar produk belum ada. Satu sesi minimal 2 foto: ringkasan dan daftar produk (bila produk banyak, sertakan foto scroll lanjutannya)." : "";
    return Response.json({ ok: true, ...result, peringatan });
  } catch (e) {
    if (e instanceof OcrError) return fail(e.message, 502);
    console.error("[ocr]", e);
    return fail("Baca otomatis gagal. Silakan isi manual.", 500);
  }
}
