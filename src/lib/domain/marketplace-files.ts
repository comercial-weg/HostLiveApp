/**
 * Spesifikasi U2/U3/U7/U8 dan bagian 5 "Cara mengenali file": jenis file mentah marketplace
 * dikenali dari kolom pengenal di baris judul (baris 1–5), bukan dari nama file.
 * Modul ini tanpa akses database supaya bisa dipakai dan diuji di mana saja.
 */
import * as XLSX from "xlsx";

export type JenisFile = "shopee_live_list" | "tiktok_live_analysis" | "shopee_overview" | "shopee_product_list" | "tiktok_core_stats" | "template_manual";
export type JenisSesi = "shopee_live_list" | "tiktok_live_analysis" | "template_manual";

export const FILE_INFO: Record<JenisFile, { label: string; platform: "shopee" | "tiktok" | "campuran"; sesi: boolean; cara: string }> = {
  shopee_live_list: { label: "Shopee Live List", platform: "shopee", sesi: true, cara: "Data Shopee Live → daftar livestream (satu baris satu live) → export. Nama file berisi sc_live_stream_list." },
  tiktok_live_analysis: { label: "TikTok Live Analysis", platform: "tiktok", sesi: true, cara: "Analitik LIVE → tabel Sesi, pilih Semua akun tertaut → Unduh. Nama file diawali Live_Analysis." },
  shopee_overview: { label: "Shopee Overview", platform: "shopee", sesi: false, cara: "Data Shopee Live → halaman ringkasan → export (.csv). Nama file berisi overview." },
  shopee_product_list: { label: "Shopee Product List", platform: "shopee", sesi: false, cara: "Data Shopee Live → daftar produk → export. Nama file berisi sc_live_product_list." },
  tiktok_core_stats: { label: "TikTok Core Stats", platform: "tiktok", sesi: false, cara: "Analitik LIVE → unduh di bagian grafik total." },
  // Contoh Bulk Upload, tab "Template Manual": hanya kalau file asli tidak ada.
  template_manual: { label: "Template Manual", platform: "campuran", sesi: true, cara: "Isi tab Template Manual (Waktu mulai, Platform, GMV, Pesanan, Penonton, Durasi detik, Brand) hanya kalau file asli tidak ada." },
};
export const JENIS_FILE_URUT: JenisFile[] = ["shopee_live_list", "tiktok_live_analysis", "shopee_overview", "shopee_product_list", "tiktok_core_stats"];

/** Judul kolom dinormalkan: huruf kecil, spasi dirapikan. */
export const normHeader = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
/** Versi longgar untuk pengenal: tanpa spasi dan tanda baca. */
const loose = (v: unknown) => normHeader(v).replace(/[^a-z0-9]/g, "");

const PENGENAL: { jenis: JenisFile | "video"; kolom: string[] }[] = [
  { jenis: "video", kolom: ["ID Video", "VV"] },
  { jenis: "tiktok_live_analysis", kolom: ["Waktu Live", "Durasi", "GMV LIVE (Rp)"] },
  { jenis: "shopee_live_list", kolom: ["Nama Livestream", "Start Time"] },
  { jenis: "shopee_overview", kolom: ["Jumlah Livestream", "Jumlah Durasi Livestream"] },
  { jenis: "shopee_product_list", kolom: ["Produk ID", "Ranking"] },
  { jenis: "tiktok_core_stats", kolom: ["Siaran LIVE", "Tayangan LIVE"] },
  { jenis: "template_manual", kolom: ["Waktu mulai", "Platform", "GMV (Rp)", "Durasi (detik)"] },
];

export type Deteksi =
  | { ok: true; jenis: JenisFile; barisJudul: number }
  | { ok: false; pesan: string };

/**
 * Sheet pertama dibaca. Workbook contoh bulk upload (sheet pertama "Baca Dulu") memakai tab
 * "Template Manual" bila tab itu berisi data selain baris contoh.
 */
export function readAoa(buf: Buffer, fileName: string): unknown[][] {
  const isCsv = /\.csv$/i.test(fileName);
  const wb = XLSX.read(isCsv ? buf.toString("utf8").replace(/^\uFEFF/, "") : buf, { type: isCsv ? "string" : "buffer", cellDates: false, raw: isCsv });
  const baca = (n: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: "" });
  const first = wb.SheetNames[0];
  if (!first) return [];
  const aoa = baca(first);
  if (detectFile(aoa).ok) return aoa;
  const tmpl = wb.SheetNames.find((n) => loose(n) === "templatemanual");
  return tmpl ? baca(tmpl) : aoa;
}

export function detectFile(aoa: unknown[][]): Deteksi {
  for (let i = 0; i < Math.min(5, aoa.length); i++) {
    const row = new Set((aoa[i] ?? []).map(loose).filter(Boolean));
    for (const p of PENGENAL) {
      if (p.kolom.every((k) => row.has(loose(k)))) {
        if (p.jenis === "video") return { ok: false, pesan: "Ini data video, bukan data LIVE. Unggah file Live List/Live Analysis dari menu LIVE di Seller Center." };
        return { ok: true, jenis: p.jenis, barisJudul: i };
      }
    }
  }
  return { ok: false, pesan: "Jenis file tidak dikenali. Yang diterima: Shopee Live List, Overview, Product List, TikTok Live Analysis, Core Stats (file asli dari Seller Center, tanpa diubah)." };
}

/**
 * Bagian 5 "Pemetaan kolom": kolom file sesi → field laporan. Nama ditulis seperti di file (huruf
 * besar/kecil dan spasi diabaikan). gmv_kroscek dipakai untuk mencocokkan dengan foto OCR (O3);
 * gmv dan pesanan adalah angka final leaderboard (L6).
 */
export const KOLOM_SESI: Record<JenisSesi, Record<string, string[]>> = {
  shopee_live_list: {
    waktu_mulai: ["Start Time"],
    durasi: ["Durasi:", "Durasi"],
    gmv: ["Penjualan(Pesanan Siap Dikirim)"],
    gmv_kroscek: ["Penjualan(Pesanan Dibuat)"],
    pesanan: ["Pesanan(Pesanan Siap Dikirim)"],
    views: ["Penonton"],
    akun: ["User Id", "User ID"],
  },
  tiktok_live_analysis: {
    waktu_mulai: ["Waktu Live"],
    durasi: ["Durasi"],
    gmv: ["GMV LIVE (Rp)"],
    gmv_kroscek: ["GMV dari LIVE (Rp)"],
    pesanan: ["Pesanan Dibayar"],
    views: ["Penonton"],
    akun: ["ID Kreator"],
  },
  template_manual: {
    waktu_mulai: ["Waktu mulai"],
    durasi_detik: ["Durasi (detik)"],
    gmv: ["GMV (Rp)"],
    pesanan: ["Pesanan"],
    views: ["Penonton"],
    akun: ["Brand"],
  },
};

/** Baris contoh di Template Manual ("CONTOH, hapus baris ini") tidak ikut dibaca. */
export const barisContoh = (row: unknown[]) => row.some((c) => typeof c === "string" && /^contoh\b/i.test(c.trim()));

/** Tanggal (YYYY-MM-DD) yang muncul di sel teks, untuk menandai periode file laporan (U8). */
export function periodeDariIsi(aoa: unknown[][], mulaiBaris = 0): { dari: string; sampai: string } | null {
  const tgl: string[] = [];
  for (const row of aoa.slice(mulaiBaris, mulaiBaris + 2000)) {
    for (const c of row ?? []) {
      if (typeof c !== "string") continue;
      for (const m of c.matchAll(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/g)) {
        const [y, mo, d] = m[1] ? [+m[1], +m[2], +m[3]] : [+m[6], +m[5], +m[4]];
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y > 2000) tgl.push(`${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
      }
    }
  }
  if (!tgl.length) return null;
  tgl.sort();
  return { dari: tgl[0], sampai: tgl[tgl.length - 1] };
}
