import "server-only";
import { TOLERANSI_KROSCEK, loadLocks, lockKey } from "./data-status";
import * as XLSX from "xlsx";
import { Actor, Row, RuleError, all, insert, nowIso, update } from "../db";
import { getSettings } from "../settings";
import { fmtTime, wibParts } from "../time";
import { Lookups, loadLookups, sessionLabel } from "./common";
import { REPORT_FIELDS } from "./tracker";
import { KOLOM_SESI, barisContoh, type JenisFile, type JenisSesi } from "./marketplace-files";

/**
 * Impor export Seller Center (Dokumen Revisi poin 11.2 jalur 2 dan 11.4).
 *
 * Admin memilih platform dan brand lalu mengunggah file Excel/CSV hasil export.
 * Setiap baris dicocokkan ke sesi terjadwal lewat platform + brand + waktu
 * mulai (selisih terkecil, maksimal `impor_toleransi_menit`), lalu dibanding
 * dengan laporan yang sudah ada:
 *   - valid   : semua angka sama (toleransi pembulatan kecil);
 *   - selisih : ada angka berbeda → saat diterapkan, angka file menjadi acuan
 *               final dan perubahan tercatat di log audit;
 *   - baru    : sesi belum punya laporan berangka → laporan dibuat dari file
 *               (langsung terverifikasi, sumber "seller_center");
 *   - tidak cocok / ganda: tidak diterapkan.
 *
 * Pemetaan kolom per platform bisa disesuaikan di Pengaturan
 * (`pemetaan_impor_seller_center`, JSON) tanpa ubah kode: nama kolom di file
 * (huruf besar/kecil diabaikan) → field laporan.
 */

export type ImportField = keyof Row<"live_reports"> | "waktu_mulai" | "tanggal" | "jam_mulai" | "durasi";

const NUM_FIELDS = new Set(REPORT_FIELDS.map((f) => f.key as string));

/** Pemetaan bawaan. Nama kolom ditulis huruf kecil. */
export const DEFAULT_MAPPING: Record<"tiktok" | "shopee", Record<string, string[]>> = {
  tiktok: {
    waktu_mulai: ["live start time", "start time", "waktu mulai", "live time", "launched time", "start date"],
    tanggal: ["date", "tanggal"],
    jam_mulai: ["start hour", "jam mulai"],
    durasi: ["duration", "live duration", "durasi"],
    gmv: ["gmv", "gross revenue", "attributed gmv", "live gmv", "gmv (rp)", "revenue"],
    views: ["views", "live views", "total views", "penayangan"],
    penonton_unik: ["viewers", "unique viewers", "penonton"],
    peak_viewers: ["peak viewers", "pcu", "peak concurrent users", "penonton puncak"],
    avg_concurrent: ["avg. concurrent viewers", "average concurrent viewers", "acu"],
    avg_watch_detik: ["avg. viewing duration", "average viewing duration", "avg. watch time", "avg viewing duration"],
    likes: ["likes", "suka"],
    komentar: ["comments", "komentar"],
    share: ["shares", "dibagikan"],
    follower_baru: ["new followers", "follows", "pengikut baru"],
    tayangan_feed: ["live impressions", "impressions", "impresi live"],
    impresi_produk: ["product impressions", "impresi produk"],
    klik_produk: ["product clicks", "klik produk"],
    pesanan: ["orders", "sku orders", "paid orders", "pesanan"],
    pembeli: ["buyers", "customers", "pembeli"],
    item_terjual: ["items sold", "units sold", "produk terjual"],
  },
  shopee: {
    waktu_mulai: ["waktu mulai", "waktu mulai live", "start time", "tanggal & waktu mulai", "waktu live"],
    tanggal: ["tanggal", "date"],
    jam_mulai: ["jam mulai"],
    durasi: ["durasi", "durasi live", "duration"],
    gmv: ["penjualan", "penjualan (rp)", "total penjualan", "gmv", "sales"],
    views: ["penonton", "total penonton", "views", "jumlah penonton"],
    penonton_unik: ["penonton unik", "viewers", "pengunjung"],
    peak_viewers: ["penonton terbanyak", "penonton puncak", "pcu", "peak viewers"],
    avg_concurrent: ["rata-rata penonton bersamaan", "acu"],
    avg_watch_detik: ["rata-rata durasi menonton", "rata-rata waktu menonton", "avg. viewing duration"],
    likes: ["suka", "likes"],
    komentar: ["komentar", "comments"],
    share: ["dibagikan", "share", "shares"],
    follower_baru: ["pengikut baru", "new followers"],
    tayangan_feed: ["impresi live", "tayangan"],
    impresi_produk: ["impresi produk", "product impressions"],
    klik_produk: ["klik produk", "product clicks"],
    add_to_cart: ["tambah ke keranjang", "add to cart", "masuk keranjang"],
    pesanan: ["pesanan", "total pesanan", "orders"],
    pembeli: ["pembeli", "buyers"],
    item_terjual: ["produk terjual", "unit terjual", "items sold"],
  },
};

export const IMPORT_FIELD_LABEL: Record<string, string> = Object.fromEntries([
  ...REPORT_FIELDS.map((f) => [f.key, f.label]),
  ["waktu_mulai", "Waktu mulai (tanggal + jam)"],
  ["tanggal", "Tanggal (jika terpisah)"],
  ["jam_mulai", "Jam mulai (jika terpisah)"],
  ["durasi", "Durasi live"],
]);

export function platformKind(L: Lookups, platformId: string): "tiktok" | "shopee" {
  const p = L.platform.get(platformId);
  return /shopee/i.test(`${p?.kode ?? ""} ${p?.nama ?? ""}`) ? "shopee" : "tiktok";
}

export async function mappingFor(kind: "tiktok" | "shopee") {
  const settings = await getSettings();
  const base = DEFAULT_MAPPING[kind];
  try {
    const custom = JSON.parse(settings.pemetaan_impor_seller_center || "{}") as Record<string, Record<string, string[] | string>>;
    const c = custom[kind] ?? {};
    const out: Record<string, string[]> = { ...base };
    for (const [field, alias] of Object.entries(c)) {
      const list = (Array.isArray(alias) ? alias : [alias]).map((a) => String(a).trim().toLowerCase()).filter(Boolean);
      if (list.length) out[field] = [...list, ...(base[field] ?? [])];
    }
    return out;
  } catch {
    return base;
  }
}

// ── Pembacaan nilai ───────────────────────────────────────────────────────

/** "Rp1.234.567", "1,234", "12,5", "12.5K", "3,2%" → angka. */
export function parseNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let t = String(v).trim().replace(/^rp\.?\s*/i, "").replace(/idr\s*/i, "").replace(/\s/g, "").replace(/%$/, "");
  if (!t || t === "-" || t === "--") return null;
  let mult = 1;
  const suf = /([kmb]|rb|jt)$/i.exec(t);
  if (suf) {
    const s = suf[1].toLowerCase();
    mult = s === "k" || s === "rb" ? 1e3 : s === "m" || s === "jt" ? 1e6 : 1e9;
    t = t.slice(0, -suf[1].length);
  }
  const hasDot = t.includes("."), hasComma = t.includes(",");
  if (hasDot && hasComma) {
    if (t.lastIndexOf(",") > t.lastIndexOf(".")) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/,/g, "");
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  } else if (hasComma) {
    t = /^-?\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  }
  const n = Number(t) * mult;
  return Number.isFinite(n) ? n : null;
}

/** "01:30:00", "1h 30m", "90 menit", "1 jam 30 menit", 90 → menit. */
export function parseMinutes(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v > 0 && v < 1 ? Math.round(v * 24 * 60) : v; // pecahan hari Excel
  const t = String(v).trim().toLowerCase();
  const hms = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
  if (hms) return hms[3] !== undefined ? Number(hms[1]) * 60 + Number(hms[2]) + Number(hms[3]) / 60 : Number(hms[1]) * 60 + Number(hms[2]);
  const h = /(\d+(?:[.,]\d+)?)\s*(h|jam|hr|hour)/.exec(t);
  const m = /(\d+(?:[.,]\d+)?)\s*(m(?!s)|min|menit)/.exec(t);
  const s = /(\d+(?:[.,]\d+)?)\s*(s|dtk|detik|sec)/.exec(t);
  if (h || m || s) return (h ? parseFloat(h[1].replace(",", ".")) * 60 : 0) + (m ? parseFloat(m[1].replace(",", ".")) : 0) + (s ? parseFloat(s[1].replace(",", ".")) / 60 : 0);
  return parseNumber(t);
}

function parseSeconds(v: unknown): number | null {
  if (typeof v === "string" && /[:a-z]/i.test(v)) {
    const m = parseMinutes(v);
    return m === null ? null : Math.round(m * 60);
  }
  if (typeof v === "number" && v > 0 && v < 1) return Math.round(v * 86400);
  return parseNumber(v);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Nilai sel tanggal/waktu → ISO UTC, dibaca sebagai jam WIB. */
export function parseStart(dateV: unknown, timeV?: unknown): string | null {
  let y = 0, mo = 0, d = 0, H = 0, M = 0;
  const fromSerial = (n: number) => {
    const c = XLSX.SSF.parse_date_code(n);
    if (!c) return false;
    y = c.y; mo = c.m; d = c.d; H = c.H; M = c.M;
    return true;
  };
  if (typeof dateV === "number") {
    if (!fromSerial(dateV)) return null;
  } else if (typeof dateV === "string" && dateV.trim()) {
    const t = dateV.trim();
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T,/]+(\d{1,2})[:.](\d{2}))?/.exec(t);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; H = +(m[4] ?? 0); M = +(m[5] ?? 0); }
    else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T,/]+(\d{1,2})[:.](\d{2}))?/.exec(t))) {
      d = +m[1]; mo = +m[2]; y = +m[3]; H = +(m[4] ?? 0); M = +(m[5] ?? 0);
      // Format Indonesia D/M/Y; bila "bulan" > 12 berarti format AS M/D/Y.
      if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    } else return null;
    const ap = /\b([AP])\.?M\.?\b/i.exec(t);
    if (ap && H <= 12) H = ap[1].toUpperCase() === "P" ? (H % 12) + 12 : H % 12;
  } else return null;
  if (timeV !== undefined && timeV !== null && timeV !== "") {
    if (typeof timeV === "number") {
      const frac = timeV % 1;
      const mins = Math.round(frac * 24 * 60);
      H = Math.floor(mins / 60); M = mins % 60;
    } else {
      const tm = /(\d{1,2})[:.](\d{2})/.exec(String(timeV));
      if (tm) { H = +tm[1]; M = +tm[2]; }
      const ap = /\b([AP])\.?M\.?\b/i.exec(String(timeV));
      if (tm && ap && H <= 12) H = ap[1].toUpperCase() === "P" ? (H % 12) + 12 : H % 12;
    }
  }
  if (!y || !mo || !d || mo > 12 || H > 23 || M > 59 || new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null;
  const dt = new Date(`${y}-${pad(mo)}-${pad(d)}T${pad(H)}:${pad(M)}:00+07:00`);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

// ── Pembacaan file dan pencocokan ─────────────────────────────────────────

export type MatchStatus = "valid" | "selisih" | "baru" | "tidak_cocok" | "ganda" | "tidak_terbaca" | "terkunci";

export type ImportRow = {
  baris: number;
  status: MatchStatus;
  mulai: string | null;
  session_id?: string;
  sesi?: string;
  report_id?: string;
  values: Record<string, number>;
  durasi_menit: number | null;
  diff: { field: string; lama: number | null; baru: number }[];
  pesan?: string;
  /** Spesifikasi O3: GMV kolom sejenis foto OCR (Shopee "Penjualan(Pesanan Dibuat)", TikTok "GMV dari LIVE (Rp)"). */
  gmv_kroscek?: number | null;
  brand_id?: string;
  /** Selisih yang akan masuk daftar cek koordinator (O2), bukan sekadar pembaruan ke angka final. */
  perluCek?: boolean;
};

export type ImportPreview = {
  kind: "tiktok" | "shopee";
  jenis?: JenisFile;
  kolom: { header: string; field: string | null }[];
  rows: ImportRow[];
  ringkasan: Record<MatchStatus, number>;
};

function readSheet(buf: Buffer, fileName: string) {
  const isCsv = /\.csv$/i.test(fileName);
  const wb = XLSX.read(isCsv ? buf.toString("utf8") : buf, { type: isCsv ? "string" : "buffer", cellDates: false, raw: isCsv });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new RuleError("File tidak berisi sheet.");
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
  // Header = baris pertama (dari 10 teratas) yang memuat kolom waktu mulai/tanggal.
  return aoa;
}

const same = (a: number | null, b: number) => a !== null && Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.001);

/** Judul kolom dibandingkan longgar: huruf kecil tanpa spasi dan tanda baca. */
const loose = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

/** Akun marketplace (Shopee "User Id" / TikTok "ID Kreator") → brand, dari Data Master brand. */
export async function akunBrandMap() {
  const m = new Map<string, string>();
  for (const b of await all("brands")) {
    if (b.deleted_at) continue;
    for (const a of String(b.akun_marketplace ?? "").split(/[,;\n]/)) if (a.trim()) m.set(loose(a), b.id);
  }
  // Template Manual memakai nama brand.
  for (const b of await all("brands")) if (!b.deleted_at && !m.has(loose(b.nama))) m.set(loose(b.nama), b.id);
  return m;
}

export type PreviewOpts = {
  /** Jenis file sesi yang sudah dikenali (Spesifikasi bagian 5); pemetaan kolom memakai nama kolom asli. */
  jenis?: JenisSesi;
  barisJudul?: number;
  aoa?: unknown[][];
};

/**
 * brandId kosong = brand diambil dari kolom akun tiap baris (User Id / ID Kreator).
 * Baris yang akunnya dipasangkan ke brand lain memakai brand pasangannya.
 */
export async function previewImport(buf: Buffer, fileName: string, platformId: string, brandId: string, opts: PreviewOpts = {}): Promise<ImportPreview> {
  const L = await loadLookups();
  const kind = platformKind(L, platformId);
  const base = await mappingFor(kind);
  // Mode file dikenali: kolom inti (waktu, durasi, GMV final, pesanan, penonton) hanya dari nama kolom asli
  // supaya kolom mirip (mis. "GMV dari LIVE (Rp)") tidak ikut terbaca sebagai GMV final (L6).
  const sesi = opts.jenis ? KOLOM_SESI[opts.jenis] : null;
  // Kolom asli file didahulukan; alias umum yang bentrok (mis. "penonton" = penonton unik) dibuang.
  const asli = sesi ? new Set(Object.values(sesi).flat().map((x) => loose(x))) : null;
  const mapping: Record<string, string[]> = sesi
    ? {
        ...sesi,
        ...Object.fromEntries(
          Object.entries(base)
            .filter(([f]) => !(f in sesi) && f !== "tanggal" && f !== "jam_mulai")
            .map(([f, al]) => [f, al.filter((x) => !asli!.has(loose(x)))]),
        ),
      }
    : base;
  const settings = await getSettings();
  const tol = Number(settings.impor_toleransi_menit) || 30;
  const aoa = opts.aoa ?? readSheet(buf, fileName);
  const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const looseMap = new Map<string, string>();
  for (const [f, aliases] of Object.entries(mapping)) for (const a of aliases) if (!looseMap.has(loose(a))) looseMap.set(loose(a), f);
  const fieldOf = (h: string) => (h ? looseMap.get(loose(h)) ?? null : null);
  const hi = opts.barisJudul ?? aoa.slice(0, 10).findIndex((r) => r.map(norm).some((h) => { const f = fieldOf(h); return f === "waktu_mulai" || f === "tanggal"; }));
  if (hi < 0) {
    // Spesifikasi U3: file salah jenis ditolak dengan pesan jelas.
    const top = aoa.slice(0, 10).flatMap((row) => row.map(norm)).filter(Boolean);
    if (top.filter((h) => /video/.test(h)).length >= 2 || top.some((h) => /judul video|video title|video id|id video/.test(h))) {
      throw new RuleError("Ini data video, bukan data LIVE. Unggah file Live List/Live Analysis dari menu LIVE di Seller Center.");
    }
  }
  if (hi < 0) throw new RuleError(`Kolom waktu mulai tidak ditemukan. Kolom yang dikenali untuk ${kind === "shopee" ? "Shopee" : "TikTok"}: ${mapping.waktu_mulai.join(", ")}. Sesuaikan pemetaan kolom di Pengaturan bila nama kolom di file berbeda.`);
  const header = aoa[hi].map(norm);
  const kolom = header.map((h) => ({ header: h, field: h ? fieldOf(h) : null })).filter((k) => k.header);
  const col = (field: string) => header.findIndex((h) => fieldOf(h) === field);
  const cStart = col("waktu_mulai"), cDate = col("tanggal"), cTime = col("jam_mulai"), cDur = col("durasi");
  const cKros = col("gmv_kroscek"), cAkun = col("akun"), cDurDet = col("durasi_detik");

  const [sessions, reports, locked, akunMap] = await Promise.all([all("live_sessions", { fresh: true }), all("live_reports", { fresh: true }), loadLocks(), akunBrandMap()]);
  const cands = sessions.filter((s) => s.platform_id === platformId && s.status !== "batal" && s.status !== "kosong");
  const brandOfRow = (r: unknown[]) => {
    const akun = cAkun >= 0 ? loose(r[cAkun]) : "";
    return (akun && akunMap.get(akun)) || brandId || null;
  };
  const repBySession = new Map(reports.map((r) => [r.session_id, r]));
  const used = new Map<string, number>();
  const rows: ImportRow[] = [];

  const startOf = (r: unknown[]) => (cStart >= 0 ? parseStart(r[cStart], cTime >= 0 ? r[cTime] : undefined) : cDate >= 0 ? parseStart(r[cDate], cTime >= 0 ? r[cTime] : undefined) : null);
  // Pencocokan global: pasangan baris–sesi dengan selisih waktu terkecil dipasangkan lebih dulu, supaya
  // baris yang mulai terlambat tidak "merebut" sesi berikutnya (mis. 10.40 → 11.00) dan membuat baris lain ganda.
  const dataRows = aoa.slice(hi + 1);
  const pairs: { i: number; s: (typeof cands)[number]; d: number }[] = [];
  dataRows.forEach((r, i) => {
    if (barisContoh(r)) return;
    const m = startOf(r);
    if (!m) return;
    const t = new Date(m).getTime();
    const b = brandOfRow(r);
    for (const s of cands) {
      if (s.brand_id !== b) continue;
      const d = Math.abs(new Date(s.mulai_at).getTime() - t) / 60_000;
      if (d <= tol) pairs.push({ i, s, d });
    }
  });
  pairs.sort((a, b) => a.d - b.d || a.i - b.i);
  const pilih = new Map<number, (typeof cands)[number]>();
  const dipakai = new Set<string>();
  for (const p of pairs) {
    if (pilih.has(p.i) || dipakai.has(p.s.id)) continue;
    pilih.set(p.i, p.s);
    dipakai.add(p.s.id);
  }

  dataRows.forEach((r, i) => {
    if (!r.some((v) => v !== "" && v !== null) || barisContoh(r)) return;
    const baris = hi + i + 2;
    const mulai = startOf(r);
    const values: Record<string, number> = {};
    header.forEach((h, ci) => {
      const f = fieldOf(h);
      if (!f || !NUM_FIELDS.has(f)) return;
      const n = f === "avg_watch_detik" ? parseSeconds(r[ci]) : parseNumber(r[ci]);
      if (n !== null) values[f] = n;
    });
    const detik = cDurDet >= 0 ? parseNumber(r[cDurDet]) : null;
    const durasi = cDur >= 0 ? parseMinutes(r[cDur]) : detik !== null ? detik / 60 : null;
    const gmv_kroscek = cKros >= 0 ? parseNumber(r[cKros]) : undefined;
    const rb = brandOfRow(r);
    if (!mulai && !Object.keys(values).length) return; // baris kosong/judul tambahan
    if (!mulai) {
      rows.push({ baris, status: "tidak_terbaca", mulai: null, values, durasi_menit: durasi, diff: [], pesan: "Waktu mulai tidak terbaca." });
      return;
    }
    if (!rb) {
      const akun = cAkun >= 0 ? String(r[cAkun] ?? "").trim() : "";
      rows.push({ baris, status: "tidak_cocok", mulai, values, durasi_menit: durasi, diff: [], gmv_kroscek, pesan: akun ? `Akun ${akun} belum dipasangkan ke brand. Isi "ID akun marketplace" di Data Master → Brand, atau pilih brand saat mengunggah.` : "Brand tidak diketahui. Pilih brand saat mengunggah." });
      return;
    }
    const t = new Date(mulai).getTime();
    const terdekat = cands
      .filter((s) => s.brand_id === rb)
      .map((s) => ({ s, d: Math.abs(new Date(s.mulai_at).getTime() - t) / 60_000 }))
      .filter((x) => x.d <= tol)
      .sort((a, b) => a.d - b.d)[0];
    const dapat = pilih.get(i);
    const best = dapat ? { s: dapat } : terdekat;
    if (!best) {
      rows.push({ baris, status: "tidak_cocok", mulai, values, durasi_menit: durasi, diff: [], gmv_kroscek, brand_id: rb, pesan: `Tidak ada sesi ${L.brandName(rb)} ${L.platformName(platformId)} dalam ±${tol} menit dari ${fmtTime(mulai)} ${wibParts(mulai).date}.` });
      return;
    }
    const s = best.s;
    const sesi = sessionLabel(s, L);
    if (!dapat || used.has(s.id)) {
      rows.push({ baris, status: "ganda", mulai, session_id: s.id, sesi, values, durasi_menit: durasi, diff: [], gmv_kroscek, brand_id: rb, pesan: `Sesi yang sama sudah dipakai baris ${used.get(s.id) ?? "lain di file ini"}.` });
      return;
    }
    used.set(s.id, baris);
    // Spesifikasi D1: unggah ulang hanya sebelum koordinator mengunci minggu itu.
    if (locked.has(lockKey(s.brand_id, s.tanggal))) {
      rows.push({ baris, status: "terkunci", mulai, session_id: s.id, sesi, values, durasi_menit: durasi, diff: [], gmv_kroscek, brand_id: rb, pesan: "Minggu ini sudah dikunci (data final). Buka kunci dulu untuk mengunggah ulang." });
      return;
    }
    const rep = repBySession.get(s.id);
    const hasNumbers = rep && REPORT_FIELDS.some((f) => rep[f.key as keyof typeof rep] !== null && rep[f.key as keyof typeof rep] !== undefined);
    if (!rep || !hasNumbers) {
      rows.push({ baris, status: "baru", mulai, session_id: s.id, sesi, report_id: rep?.id, values, durasi_menit: durasi, diff: [], gmv_kroscek, brand_id: rb });
      return;
    }
    const diff = Object.entries(values)
      .map(([field, baru]) => ({ field, lama: (rep[field as keyof typeof rep] as number | null) ?? null, baru }))
      .filter((d) => !same(d.lama, d.baru));
    const row: ImportRow = { baris, status: diff.length ? "selisih" : "valid", mulai, session_id: s.id, sesi, report_id: rep.id, values, durasi_menit: durasi, diff, gmv_kroscek, brand_id: rb };
    row.perluCek = diff.length > 0 && rep.sumber !== "seller_center" && bedaKroscek(row, rep.gmv ?? null).length > 0;
    rows.push(row);
  });

  const ringkasan = { valid: 0, selisih: 0, baru: 0, tidak_cocok: 0, ganda: 0, tidak_terbaca: 0, terkunci: 0 } as Record<MatchStatus, number>;
  for (const r of rows) ringkasan[r.status]++;
  return { kind, jenis: opts.jenis, kolom, rows, ringkasan };
}

/**
 * Spesifikasi O2/O3: apakah angka host/OCR berbeda dari file. Bila file punya kolom kroscek
 * (mode file dikenali), hanya GMV yang dikroscek, memakai kolom sejenis foto OCR; angka lain
 * (mis. pesanan "Siap Dikirim" vs foto "Pesanan Dibuat") memang beda definisi.
 */
export function bedaKroscek(r: Pick<ImportRow, "diff" | "gmv_kroscek">, lamaGmv?: number | null) {
  if (r.gmv_kroscek !== undefined) {
    if (r.gmv_kroscek === null || lamaGmv === null || lamaGmv === undefined) return [];
    const b = r.gmv_kroscek;
    return Math.abs(b - lamaGmv) > Math.max(1, Math.abs(b) * TOLERANSI_KROSCEK) ? [{ field: "gmv", lama: lamaGmv, baru: b }] : [];
  }
  return r.diff.filter((d) => d.lama !== null && Math.abs(d.baru - d.lama) > Math.max(1, Math.abs(d.baru) * TOLERANSI_KROSCEK));
}

/** Menerapkan hasil pratinjau: selisih diperbarui (acuan final file), baru dibuat. */
export type ImportMeta = { hash?: string; brand_id?: string; platform_id?: string; jenis_file?: string; minggu?: string; periode_dari?: string; periode_sampai?: string };

export async function applyImport(preview: ImportPreview, fileUrl: string, fileName: string, actor: Actor, meta: ImportMeta = {}) {
  const sessions = new Map((await all("live_sessions", { fresh: true })).map((s) => [s.id, s]));
  const reports = new Map((await all("live_reports", { fresh: true })).map((x) => [x.id, x]));
  let diperbarui = 0, dibuat = 0, selisihBesar = 0;
  for (const r of preview.rows) {
    // O2: angka yang sama dengan file → terverifikasi.
    if (r.status === "valid" && r.report_id && reports.get(r.report_id)?.status_data !== "terverifikasi") {
      await update("live_reports", r.report_id, { status_data: "terverifikasi" }, actor, `kroscek file (${fileName}): cocok`);
      continue;
    }
    if (r.status !== "selisih" && r.status !== "baru") continue;
    const s = sessions.get(r.session_id!);
    if (!s) continue;
    const aktual: Partial<Row<"live_reports">> = {};
    if (r.mulai && r.durasi_menit) {
      aktual.mulai_aktual = r.mulai;
      aktual.selesai_aktual = new Date(new Date(r.mulai).getTime() + r.durasi_menit * 60_000).toISOString();
    }
    if (r.status === "selisih" && r.report_id) {
      const patch = Object.fromEntries(r.diff.map((d) => [d.field, d.baru])) as Partial<Row<"live_reports">>;
      const ket = r.diff.map((d) => `${d.field} ${d.lama ?? "-"}→${d.baru}`).join(", ");
      // O2/O5: angka final dari file. Selisih di atas toleransi 1% (angka TikTok dibulatkan) dicek koordinator.
      // Isian yang sebelumnya kosong hanya dilengkapi, bukan selisih.
      const lamaGmv = (reports.get(r.report_id)?.gmv as number | null | undefined) ?? null;
      const beda = bedaKroscek(r, lamaGmv);
      // Unggah ulang file yang lebih baru (angka sebelumnya juga dari file) bukan selisih OCR/host:
      // angka diperbarui; selisih lama yang belum dicek tetap menunggu dengan angka host/OCR aslinya.
      const lamaRep = reports.get(r.report_id);
      const dariFile = lamaRep?.sumber === "seller_center";
      const tetapSelisih = dariFile && lamaRep?.status_data === "selisih";
      const besar = (!dariFile && beda.length > 0) || tetapSelisih;
      if (besar) selisihBesar++;
      const sebelum = tetapSelisih ? lamaRep?.angka_sebelum_file ?? null : besar ? Object.fromEntries(beda.map((d) => [d.field, d.lama])) : null;
      await update("live_reports", r.report_id, { ...patch, sumber: "seller_center", status_data: besar ? "selisih" : "terverifikasi", angka_sebelum_file: sebelum }, actor, `impor seller center (${fileName}): ${ket}`.slice(0, 480));
      diperbarui++;
    } else if (r.status === "baru") {
      const data: Partial<Row<"live_reports">> = {
        ...(r.values as Partial<Row<"live_reports">>),
        ...aktual,
        sumber: "seller_center",
        status_data: "terverifikasi",
        status: "diverifikasi",
        verified_by: actor?.id ?? "",
        verified_at: nowIso(),
        diisi_oleh: actor?.id ?? "",
        catatan_verifikasi: `Dibuat dari impor Seller Center (${fileName}); angka file menjadi acuan final.`,
      };
      if (r.report_id) await update("live_reports", r.report_id, data, actor, `impor seller center (${fileName}): laporan dilengkapi dari file`);
      else await insert("live_reports", { session_id: s.id, ...data }, actor);
      dibuat++;
    }
  }
  const gagal = preview.rows.filter((r) => ["tidak_cocok", "ganda", "tidak_terbaca", "terkunci"].includes(r.status));
  await insert("data_imports", {
    jenis: `seller_center_${preview.kind}`, file_url: fileUrl, jumlah_baris: preview.rows.length,
    baris_berhasil: diperbarui + dibuat + preview.ringkasan.valid, baris_gagal: gagal.length,
    catatan_error: { ringkasan: preview.ringkasan, diperbarui, dibuat, selisihBesar, gagal: gagal.slice(0, 50).map((g) => ({ baris: g.baris, pesan: g.pesan, mulai: g.mulai ?? "", status: g.status })) },
    diimpor_oleh: actor?.id ?? "",
    hash_isi: meta.hash ?? "", brand_id: meta.brand_id ?? "", platform_id: meta.platform_id ?? "",
    jenis_file: meta.jenis_file ?? "", minggu: meta.minggu ?? "", periode_dari: meta.periode_dari ?? "", periode_sampai: meta.periode_sampai ?? "",
    status_file: "diterima", nama_file: fileName,
  }, actor);
  return { diperbarui, dibuat, selisihBesar, valid: preview.ringkasan.valid, gagal: gagal.length };
}
