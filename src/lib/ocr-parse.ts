/**
 * Revisi #7 — fungsi murni untuk hasil baca foto dashboard live (tanpa I/O,
 * aman dipakai di server maupun tes). Pemanggilan model ada di `ocr.ts`.
 */

/** Field laporan yang bisa diisi dari foto dashboard. */
export const OCR_METRIC_KEYS = [
  "views",
  "penonton_unik",
  "peak_viewers",
  "penonton_1menit",
  "avg_concurrent",
  "avg_watch_detik",
  "likes",
  "komentar",
  "share",
  "follower_baru",
  "impresi_produk",
  "klik_produk",
  "add_to_cart",
  "pesanan",
  "pembeli",
  "item_terjual",
  "gmv",
] as const;
export type OcrMetricKey = (typeof OCR_METRIC_KEYS)[number];

const SUFFIX: Record<string, number> = {
  k: 1e3, rb: 1e3, ribu: 1e3,
  jt: 1e6, juta: 1e6,
  mlr: 1e9, miliar: 1e9, milyar: 1e9,
};

/**
 * Ubah angka gaya dashboard Indonesia menjadi number.
 * "1.456.000" → 1456000, "Rp1.456.000" → 1456000, "1,2rb" → 1200, "1,5jt" → 1500000,
 * "37,8%" → 37.8. Nilai kosong/tidak terbaca/ambigu → null.
 */
export function parseAngkaId(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let s = v.trim().toLowerCase().replace(/\s+/g, "");
  if (!s || s === "-" || s === "—") return null;
  s = s.replace(/^rp\.?/, "").replace(/%$/, "");
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  const m = s.match(/^([\d.,]+)([a-z]*)$/);
  if (!m) return null;
  const [, body, suf] = m;
  let mult = 1;
  if (suf) {
    if (!(suf in SUFFIX)) return null; // mis. "m" ambigu (juta/miliar) → isi manual
    mult = SUFFIX[suf];
  }
  const lastDot = body.lastIndexOf(".");
  const lastComma = body.lastIndexOf(",");
  let normal: string;
  if (lastDot >= 0 && lastComma >= 0) {
    // Pemisah yang muncul terakhir adalah desimal.
    const dec = lastDot > lastComma ? "." : ",";
    const thou = dec === "." ? "," : ".";
    normal = body.split(thou).join("").replace(dec, ".");
  } else if (lastComma >= 0) {
    // Gaya Indonesia: koma = desimal. Pola 1,234,567 tanpa akhiran dianggap ribuan (gaya Inggris).
    normal = !suf && /^\d{1,3}(,\d{3})+$/.test(body) ? body.replace(/,/g, "") : body.replace(",", ".");
  } else if (lastDot >= 0) {
    // Titik = pemisah ribuan bila polanya 1.234(.567); selain itu desimal.
    normal = !suf && /^\d{1,3}(\.\d{3})+$/.test(body) ? body.replace(/\./g, "") : body;
  } else {
    normal = body;
  }
  if (!/^\d+(\.\d+)?$/.test(normal)) return null;
  const n = Number(normal) * mult;
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

/** Angka hitungan/rupiah: bulat dan tidak negatif, selain itu null. */
export function toCount(v: unknown): number | null {
  const n = parseAngkaId(v);
  if (n === null || n < 0) return null;
  return Math.round(n);
}

// ── Pencocokan nama produk dengan katalog ─────────────────────────────────

function norm(s: string) {
  return s
    .toLowerCase()
    .replace(/(\.{3}|…)\s*$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function bigrams(s: string) {
  const t = s.replace(/ /g, "");
  const out = new Map<string, number>();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

function dice(a: string, b: string) {
  const A = bigrams(a);
  const B = bigrams(b);
  let total = 0;
  let inter = 0;
  for (const v of A.values()) total += v;
  for (const v of B.values()) total += v;
  for (const [g, v] of A) inter += Math.min(v, B.get(g) ?? 0);
  return total ? (2 * inter) / total : 0;
}

/** Skor kemiripan 0..1 antara nama di dashboard dan produk katalog. */
export function productScore(dashboardName: string, p: { nama: string; sku?: string }) {
  const a = norm(dashboardName);
  const b = norm(p.nama);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sku = norm(p.sku ?? "");
  if (sku.length >= 3 && ` ${a} `.includes(` ${sku} `)) return 0.95;
  // Nama di dashboard sering terpotong ("Serum Vitamin C 20ml Bri...").
  if (a.length >= 8 && b.startsWith(a)) return 0.9;
  if (b.length >= 8 && a.startsWith(b)) return 0.85;
  const ta = new Set(a.split(" "));
  const tb = new Set(b.split(" "));
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  const tokens = (2 * common) / (ta.size + tb.size);
  return Math.max(tokens, dice(a, b)) * 0.8 + Math.min(tokens, dice(a, b)) * 0.2;
}

export const MATCH_THRESHOLD = 0.5;

export type OcrProductRaw = { nama: string; klik?: unknown; pesanan?: unknown; terjual?: unknown; penjualan?: unknown };
export type MatchedProduct = {
  product_id: string;
  nama_katalog: string;
  nama_dashboard: string;
  skor: number;
  qty: number | null;
  gmv: number | null;
};

/**
 * Urutkan produk dashboard menurut penjualan, cocokkan ke katalog brand
 * (satu produk katalog hanya sekali), ambil 3 teratas yang cocok.
 */
export function matchTopProducts(raw: OcrProductRaw[], catalog: { id: string; nama: string; sku?: string }[], limit = 3) {
  const rows = raw
    .filter((r) => r && typeof r.nama === "string" && r.nama.trim())
    .map((r) => ({ nama: r.nama.trim(), qty: toCount(r.terjual), gmv: toCount(r.penjualan) }))
    .sort((x, y) => (y.gmv ?? -1) - (x.gmv ?? -1) || (y.qty ?? -1) - (x.qty ?? -1));
  const used = new Set<string>();
  const top: MatchedProduct[] = [];
  const unmatched: string[] = [];
  for (const r of rows) {
    if (top.length >= limit) break;
    let best: { id: string; nama: string; s: number } | null = null;
    for (const p of catalog) {
      if (used.has(p.id)) continue;
      const s = productScore(r.nama, p);
      if (!best || s > best.s) best = { id: p.id, nama: p.nama, s };
    }
    if (best && best.s >= MATCH_THRESHOLD) {
      used.add(best.id);
      top.push({ product_id: best.id, nama_katalog: best.nama, nama_dashboard: r.nama, skor: Math.round(best.s * 100) / 100, qty: r.qty, gmv: r.gmv });
    } else {
      unmatched.push(r.nama);
    }
  }
  return { top, unmatched };
}

// ── Normalisasi hasil model ───────────────────────────────────────────────

/** Masalah kualitas foto (Dokumen Revisi poin 11.3): foto seperti ini ditolak, bukan disimpan diam-diam. */
export const MASALAH_FOTO = {
  buram: "foto buram/tidak tajam",
  terpotong: "angka utama terpotong atau tidak terlihat semua",
  miring: "foto miring",
  pantulan: "ada pantulan cahaya yang menutupi angka",
  tertutup: "angka tertutup pop-up, kursor, atau jendela lain",
  layar_live: "ini foto layar saat live, bukan halaman dashboard sesi setelah selesai",
} as const;
export type MasalahFoto = keyof typeof MASALAH_FOTO;

export type OcrRaw = {
  bukan_dashboard?: boolean;
  masalah_foto?: MasalahFoto[];
  ada_ringkasan?: boolean;
  ada_daftar_produk?: boolean;
  metrik?: Partial<Record<string, unknown>>;
  kurang_yakin?: unknown;
  produk?: OcrProductRaw[] | null;
};

export type OcrResult = {
  values: Partial<Record<OcrMetricKey, number>>;
  rendah: OcrMetricKey[];
  produk: MatchedProduct[];
  tak_cocok: string[];
  kosong: OcrMetricKey[];
};

/** Validasi + paksa tipe hasil model; buang nilai yang tidak masuk akal. */
export function normalizeOcr(raw: OcrRaw, catalog: { id: string; nama: string; sku?: string }[]): OcrResult {
  const values: Partial<Record<OcrMetricKey, number>> = {};
  const kosong: OcrMetricKey[] = [];
  const m = raw.metrik ?? {};
  for (const k of OCR_METRIC_KEYS) {
    const n = toCount(m[k]);
    if (n === null) kosong.push(k);
    else values[k] = n;
  }
  // Konsistensi dasar: nilai yang jelas mustahil dianggap kurang yakin (tetap diisi, ditandai).
  const rendah = new Set<OcrMetricKey>(
    (Array.isArray(raw.kurang_yakin) ? raw.kurang_yakin : []).filter((k): k is OcrMetricKey => (OCR_METRIC_KEYS as readonly string[]).includes(k as string)),
  );
  const gt = (a: OcrMetricKey, b: OcrMetricKey) => values[a] !== undefined && values[b] !== undefined && values[a]! > values[b]!;
  if (gt("pembeli", "pesanan")) rendah.add("pembeli").add("pesanan");
  if (gt("peak_viewers", "views")) rendah.add("peak_viewers").add("views");
  if (gt("penonton_unik", "views")) rendah.add("penonton_unik").add("views");
  if (gt("pesanan", "item_terjual")) rendah.add("pesanan").add("item_terjual");
  const { top, unmatched } = matchTopProducts(Array.isArray(raw.produk) ? raw.produk : [], catalog);
  return { values, rendah: [...rendah].filter((k) => values[k] !== undefined), produk: top, tak_cocok: unmatched, kosong };
}
