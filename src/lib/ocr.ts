import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { MASALAH_FOTO, OCR_METRIC_KEYS, OcrRaw } from "./ocr-parse";

/**
 * Revisi #7 — baca angka dari foto/screenshot dashboard live memakai Claude (vision).
 * Hanya pembantu: hasilnya draf yang bisa diubah, input manual tetap jalan.
 * Butuh env ANTHROPIC_API_KEY (server saja).
 */

export const OCR_MAX_BYTES = 5 * 1024 * 1024;
/** Ringkasan + daftar produk + foto scroll lanjutan daftar produk (poin 11.3). */
export const OCR_MAX_FILES = 5;
export const OCR_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type MediaType = (typeof OCR_MEDIA_TYPES)[number];

export function ocrEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const num = z.number().nullable();
const OcrSchema = z.object({
  bukan_dashboard: z.boolean(),
  masalah_foto: z.array(z.enum(Object.keys(MASALAH_FOTO) as [keyof typeof MASALAH_FOTO, ...(keyof typeof MASALAH_FOTO)[]])),
  ada_ringkasan: z.boolean(),
  ada_daftar_produk: z.boolean(),
  metrik: z.object(Object.fromEntries(OCR_METRIC_KEYS.map((k) => [k, num])) as Record<(typeof OCR_METRIC_KEYS)[number], typeof num>),
  kurang_yakin: z.array(z.enum(OCR_METRIC_KEYS)),
  produk: z.array(
    z.object({ nama: z.string(), klik: num, pesanan: num, terjual: num, penjualan: num }),
  ),
});

const PROMPT = `Gambar terlampir adalah screenshot/foto dashboard hasil live streaming e-commerce (mis. Shopee Live "Wawasan Livestream", TikTok Shop LIVE). Bisa ada lebih dari satu gambar: ringkasan metrik dan tabel produk. Salin angka yang tertulis apa adanya ke field berikut.

Pemetaan label → field:
- Penjualan / GMV / Pendapatan → gmv (rupiah)
- Dilihat / Total penonton / Tayangan / Views → views
- Penonton / Penonton unik / Unique viewers → penonton_unik
- Penonton tertinggi / Peak / PCU → peak_viewers
- Penonton Aktif / Penonton > 1 menit / Engaged viewers → penonton_1menit
- Rata-rata penonton bersamaan / Avg concurrent → avg_concurrent
- Rata-rata durasi tonton → avg_watch_detik (ubah ke detik)
- Likes / Suka → likes; Komentar → komentar; Bagikan / Share → share; Pengikut baru → follower_baru
- Impresi produk → impresi_produk; Klik produk → klik_produk; Tambah ke Keranjang / Add to cart → add_to_cart
- Pesanan → pesanan; Pembeli → pembeli; Produk terjual / Item terjual → item_terjual

Aturan angka:
- Kembalikan bilangan biasa tanpa pemisah. Dashboard Indonesia memakai titik sebagai pemisah ribuan dan koma sebagai desimal: "Rp1.456.000" → 1456000, "1,2rb" → 1200, "1,5jt" → 1500000.
- Rupiah dalam rupiah penuh (bukan ribuan). Persentase jangan dimasukkan ke field hitungan.
- Jika sebuah metrik tidak ada, terpotong, buram, atau Anda tidak yakin labelnya, isi null. Jangan menebak atau menghitung sendiri.
- Masukkan ke kurang_yakin nama field yang terbaca tetapi angkanya kurang jelas.
- produk: setiap baris tabel produk (nama persis seperti tertulis, klik produk, pesanan, produk terjual, penjualan rupiah). Kosongkan array jika tidak ada tabel produk.
- bukan_dashboard = true bila gambar sama sekali bukan dashboard live.

Pemeriksaan kualitas (isi masalah_foto, kosongkan bila foto layak):
- buram: angka sulit dibaca karena tidak tajam/goyang/resolusi rendah.
- terpotong: angka utama (penjualan/penonton/pesanan) tidak terlihat utuh atau terpotong tepi foto.
- miring: foto layar diambil sangat miring sehingga angka sulit dibaca.
- pantulan: pantulan cahaya/silau menutupi sebagian angka.
- tertutup: angka tertutup pop-up, kursor, notifikasi, atau jendela lain.
- layar_live: gambar adalah layar aplikasi saat siaran berlangsung (kolom chat, tombol live), bukan halaman ringkasan/dashboard sesi.
Hanya laporkan masalah yang benar-benar menghalangi pembacaan angka.
- ada_ringkasan = true bila ada gambar berisi ringkasan angka utama sesi.
- ada_daftar_produk = true bila ada gambar berisi daftar/tabel produk.`;

export class OcrError extends Error {}

function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "Waktu baca foto habis. Coba lagi dengan foto yang lebih kecil, atau isi manual.";
  if (e instanceof Anthropic.APIConnectionError) return "Tidak bisa terhubung ke layanan baca otomatis. Periksa koneksi lalu coba lagi, atau isi manual.";
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "Kunci layanan baca otomatis tidak valid. Hubungi admin; sementara silakan isi manual.";
  if (e instanceof Anthropic.RateLimitError) return "Kuota/batas baca otomatis sedang penuh. Coba lagi beberapa menit lagi, atau isi manual.";
  if (e instanceof Anthropic.BadRequestError) return "Foto tidak bisa diproses (format atau ukuran tidak didukung). Silakan isi manual.";
  if (e instanceof Anthropic.APIError) return "Layanan baca otomatis sedang gangguan. Silakan isi manual atau coba lagi nanti.";
  return "Baca otomatis gagal. Silakan isi manual.";
}

export async function readDashboardImages(images: { data: Buffer; mediaType: string }[]): Promise<OcrRaw> {
  if (!ocrEnabled()) throw new OcrError("Baca otomatis belum aktif (ANTHROPIC_API_KEY belum diisi). Silakan isi manual.");
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 50_000, maxRetries: 1 });
  const content: Anthropic.ContentBlockParam[] = images.map((img) => ({
    type: "image",
    source: { type: "base64", media_type: img.mediaType as MediaType, data: img.data.toString("base64") },
  }));
  content.push({ type: "text", text: PROMPT });

  let res: Anthropic.Message;
  try {
    res = await client.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      output_config: { effort: "low", format: zodOutputFormat(OcrSchema) },
      messages: [{ role: "user", content }],
    });
  } catch (e) {
    console.error("[ocr]", e);
    throw new OcrError(friendlyError(e));
  }
  if (res.stop_reason === "refusal") throw new OcrError("Foto tidak bisa dibaca otomatis. Silakan isi manual.");
  if (res.stop_reason === "max_tokens") throw new OcrError("Hasil baca terlalu panjang/terpotong. Coba unggah lebih sedikit foto, atau isi manual.");
  const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new OcrError("Hasil baca tidak terbaca. Silakan isi manual.");
  }
  const parsed = OcrSchema.safeParse(json);
  if (!parsed.success) throw new OcrError("Hasil baca tidak lengkap. Silakan isi manual.");
  if (parsed.data.bukan_dashboard) throw new OcrError("Foto tidak terlihat seperti dashboard live. Unggah screenshot dashboard, atau isi manual.");
  return parsed.data;
}
