import "server-only";
import { all, insert, insertMany, update, updateWhere, softDelete, where, nowIso, Row, TableName, RuleError, Actor } from "../db";
import { ROLE_CODES, RoleCode, SessionUser, can, hasRole } from "../rbac";
import { normalizeWa, hashPassword } from "../auth";
import { DEFAULT_TEMPLATES } from "../notify";
import { addDays, mondayOf, namaHari, todayWib } from "../time";
import { SKEMA_OPTS } from "./skema";

/**
 * Konfigurasi data master sederhana (form + daftar). Satu konfigurasi dipakai
 * oleh halaman /master/[slug] dan server action penyimpanannya.
 */

export type FieldType = "text" | "number" | "bool" | "select" | "date" | "time" | "textarea" | "list";
export type OptionSource = "brands" | "platforms" | "studios" | "users" | [string, string][];

export type FieldDef = {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: OptionSource;
  /** Pilihan kosong diperbolehkan untuk select (misalnya brand "semua"). */
  emptyLabel?: string;
  hint?: string;
  default?: string | number | boolean;
  step?: string;
};

export type MasterConfig = {
  slug: string;
  table: TableName;
  title: string;
  desc: string;
  fields: FieldDef[];
  /** Kolom yang tampil di daftar. */
  list: string[];
  /** Tabel + kolom yang merujuk baris ini (data terpakai tidak bisa dihapus). */
  refs: [TableName, string][];
  sort?: (a: Record<string, unknown>, b: Record<string, unknown>) => number;
};

const HARI_OPTS: [string, string][] = [1, 2, 3, 4, 5, 6, 0].map((d) => [String(d), namaHari(d)]);

export const JENIS_JAM: [string, string][] = [
  ["reguler", "Reguler"],
  ["lembur_reguler", "Lembur reguler"],
  ["lembur_additional", "Lembur additional (22.00–02.00)"],
  ["ramadan", "Ramadan"],
  ["kampanye", "Kampanye"],
  ["transport", "Transport"],
];

/** Revisi #16: kategori brand hanya dua. */
export const KATEGORI_BRAND: [string, string][] = [["womenswear", "Womenswear"], ["menswear", "Menswear"]];
/** Pemetaan kategori lama → baru (migrasi data). Yang bukan menswear masuk womenswear. */
export function kategoriBaru(k: string | null | undefined) {
  return String(k ?? "").trim().toLowerCase() === "menswear" ? "menswear" : "womenswear";
}

/** Revisi #19: tier fee host freelance. Nilai per jam diatur di Rate card (kolom Tier). */
export const TIER_OPTS: [string, string][] = [["1", "Tier 1"], ["2", "Tier 2"], ["3", "Tier 3"]];

export const MASTERS: MasterConfig[] = [
  {
    slug: "brands",
    table: "brands",
    title: "Brand",
    desc: "Nama, kategori (Womenswear/Menswear), dan logo brand.",
    fields: [
      { key: "nama", label: "Nama brand", type: "text", required: true },
      { key: "kategori", label: "Kategori", type: "select", options: KATEGORI_BRAND, required: true },
      { key: "logo_url", label: "URL logo", type: "text" },
      { key: "akun_marketplace", label: "ID akun marketplace", type: "text", hint: "Shopee \"User Id\" dan TikTok \"ID Kreator\" milik brand ini, pisahkan dengan koma. Dipakai impor file untuk mengenali brand." },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["nama", "kategori", "aktif"],
    refs: [["live_sessions", "brand_id"], ["products", "brand_id"], ["slot_templates", "brand_id"], ["rate_cards", "brand_id"], ["user_brand_access", "brand_id"], ["schedule_weeks", "brand_id"]],
  },
  {
    slug: "platforms",
    table: "platforms",
    title: "Platform",
    desc: "TikTok Shop, Shopee, dan aturan khususnya.",
    fields: [
      { key: "nama", label: "Nama platform", type: "text", required: true },
      { key: "kode", label: "Kode", type: "text", required: true, hint: "Misalnya tiktok, shopee" },
      { key: "aturan_khusus", label: "Aturan khusus", type: "textarea", hint: "Misalnya host wajib tampil, wajib berbahasa Indonesia" },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["nama", "kode", "aturan_khusus", "aktif"],
    refs: [["live_sessions", "platform_id"], ["slot_templates", "platform_id"]],
  },
  {
    slug: "studios",
    table: "studios",
    title: "Studio",
    desc: "Nama, alamat, titik lokasi, dan radius absen.",
    fields: [
      { key: "nama", label: "Nama studio", type: "text", required: true },
      { key: "alamat", label: "Alamat", type: "textarea" },
      { key: "lat", label: "Latitude", type: "number", required: true, step: "any" },
      { key: "lng", label: "Longitude", type: "number", required: true, step: "any" },
      { key: "radius_meter", label: "Radius absen (meter)", type: "number", default: 100 },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["nama", "alamat", "lat", "lng", "radius_meter", "aktif"],
    refs: [["live_sessions", "studio_id"], ["slot_templates", "studio_id"], ["studio_equipment", "studio_id"]],
  },
  {
    slug: "products",
    table: "products",
    title: "Produk",
    desc: "SKU, nama, dan rentang harga per brand. Dipakai untuk 3 produk terlaris dan validasi GMV.",
    fields: [
      { key: "brand_id", label: "Brand", type: "select", options: "brands", required: true },
      { key: "sku", label: "SKU", type: "text", required: true },
      { key: "nama", label: "Nama produk", type: "text", required: true },
      { key: "harga_min", label: "Harga termurah", type: "number", required: true },
      { key: "harga_max", label: "Harga termahal", type: "number", required: true },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["brand_id", "sku", "nama", "harga_min", "harga_max", "aktif"],
    refs: [["live_report_products", "product_id"], ["live_events", "product_id"]],
  },
  {
    slug: "slot-templates",
    table: "slot_templates",
    title: "Template slot",
    desc: "Pola jam per brand dan platform, dipakai membuat draf jadwal mingguan. Skema Payday/Twindate/Ramadan dipakai otomatis pada tanggal kampanye berjenis sama; brand tanpa template event memakai template reguler.",
    fields: [
      { key: "brand_id", label: "Brand", type: "select", options: "brands", required: true },
      { key: "skema", label: "Skema", type: "select", options: SKEMA_OPTS.filter(([k]) => k !== "reguler"), emptyLabel: "Reguler", hint: "Reguler untuk hari biasa; event dipakai pada tanggal Kalender kampanye berjenis sama." },
      { key: "hari_event", label: "Hari ke- (event)", type: "number", hint: "Khusus skema event: 1 = hari pertama kampanye, 2 = hari kedua. Kosongkan = setiap hari event." },
      { key: "platform_id", label: "Platform", type: "select", options: "platforms", required: true },
      { key: "studio_id", label: "Studio", type: "select", options: "studios", required: true },
      { key: "hari", label: "Hari", type: "select", options: HARI_OPTS, emptyLabel: "Setiap hari", hint: "Kosongkan = berlaku setiap hari (biasanya untuk skema event)." },
      { key: "jam_mulai", label: "Jam mulai", type: "time", required: true },
      { key: "jam_selesai", label: "Jam selesai", type: "time", required: true, hint: "Lebih kecil dari jam mulai berarti lewat tengah malam" },
      { key: "butuh_host", label: "Jumlah host", type: "number", default: 1 },
      { key: "butuh_op", label: "Jumlah OP", type: "number", default: 0, hint: "Saat ini OP hanya ada di Heylocal; isi 0 untuk brand lain." },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["brand_id", "skema", "hari_event", "platform_id", "studio_id", "hari", "jam_mulai", "jam_selesai", "butuh_host", "butuh_op", "aktif"],
    refs: [],
    sort: (a, b) =>
      String(a.brand_id).localeCompare(String(b.brand_id)) ||
      String(a.skema || "reguler").localeCompare(String(b.skema || "reguler")) ||
      Number(a.hari_event ?? 0) - Number(b.hari_event ?? 0) ||
      String(a.platform_id).localeCompare(String(b.platform_id)) ||
      (a.hari === null || a.hari === "" ? -1 : (Number(a.hari) + 6) % 7) - (b.hari === null || b.hari === "" ? -1 : (Number(b.hari) + 6) % 7) ||
      String(a.jam_mulai).localeCompare(String(b.jam_mulai)),
  },
  {
    slug: "rate-cards",
    table: "rate_cards",
    title: "Rate card",
    desc: "Tarif per peran, status kerja, brand, jenis jam, tier, dan tanggal berlaku. Rentang berlaku tidak boleh beririsan. Tier hanya untuk host freelance: tarif bertier dipakai bila akun punya tier yang berlaku pada tanggal sesi; tanpa tier dipakai tarif \"Semua tier\".",
    fields: [
      { key: "peran", label: "Peran", type: "select", options: [["host", "Host"], ["op", "OP"]], required: true },
      { key: "status_kerja", label: "Status kerja", type: "select", options: [["freelance", "Freelance"], ["inhouse", "In-house"]], required: true },
      { key: "brand_id", label: "Brand", type: "select", options: "brands", emptyLabel: "Semua brand" },
      { key: "jenis_jam", label: "Jenis jam", type: "select", options: JENIS_JAM, required: true },
      { key: "tier", label: "Tier", type: "select", options: TIER_OPTS, emptyLabel: "Semua tier", hint: "Hanya untuk host freelance" },
      { key: "satuan", label: "Satuan", type: "select", options: [["jam", "per jam"], ["hari", "per hari"]], default: "jam" },
      { key: "nilai", label: "Nilai (Rp)", type: "number", required: true },
      { key: "berlaku_mulai", label: "Berlaku mulai", type: "date", required: true },
      { key: "berlaku_sampai", label: "Berlaku sampai", type: "date", hint: "Kosongkan jika masih berlaku" },
    ],
    list: ["peran", "status_kerja", "brand_id", "jenis_jam", "tier", "satuan", "nilai", "berlaku_mulai", "berlaku_sampai"],
    refs: [["payment_items", "rate_id"]],
  },
  {
    slug: "campaigns",
    table: "campaigns",
    title: "Kalender kampanye",
    desc: "Payday, Twindate (double date), dan Ramadan. Tanggal kampanye diberi badge di tabel jadwal dan memakai template slot berskema sama bila brand punya; slot tambahan dipakai untuk brand tanpa template event.",
    fields: [
      { key: "nama", label: "Nama kampanye", type: "text", required: true },
      { key: "jenis", label: "Jenis", type: "select", options: [["double_date", "Twindate / double date"], ["payday", "Payday"], ["ramadan", "Ramadan"], ["lainnya", "Lainnya"]], required: true },
      { key: "tgl_mulai", label: "Tanggal mulai", type: "date", required: true },
      { key: "tgl_selesai", label: "Tanggal selesai", type: "date", required: true },
      { key: "slot_tambahan", label: "Slot tambahan", type: "list", hint: "Pisahkan dengan koma, misalnya 22:00-02:00" },
      { key: "transport_aktif", label: "Transport aktif", type: "bool" },
    ],
    list: ["nama", "jenis", "tgl_mulai", "tgl_selesai", "slot_tambahan", "transport_aktif"],
    refs: [["live_sessions", "campaign_id"]],
  },
  {
    slug: "signatories",
    table: "signatories",
    title: "Penandatangan",
    desc: "Urutan dan jabatan penandatangan per jenis dokumen. Nama dan jabatan disalin ke dokumen saat menyetujui.",
    fields: [
      { key: "jenis_dokumen", label: "Jenis dokumen", type: "select", options: [["form_pembayaran", "Form Pengajuan Pembayaran"], ["internal_memo", "Internal Memo"], ["rekap_lembur", "Rekap lembur HR"], ["form_transport", "Form transport"], ["berita_acara", "Berita acara penyesuaian"]], required: true },
      { key: "brand_id", label: "Brand", type: "select", options: "brands", emptyLabel: "Semua brand" },
      { key: "urutan", label: "Urutan", type: "number", required: true, default: 1 },
      { key: "peran_ttd", label: "Peran tanda tangan", type: "select", options: [["diajukan", "Diajukan oleh"], ["dibuat", "Dibuat oleh"], ["disetujui", "Disetujui oleh"], ["diketahui", "Diketahui oleh"]], required: true },
      { key: "user_id", label: "Akun (untuk persetujuan di aplikasi)", type: "select", options: "users", emptyLabel: "— tanpa akun —" },
      { key: "nama", label: "Nama", type: "text", hint: "Kosongkan untuk memakai nama akun" },
      { key: "jabatan", label: "Jabatan", type: "text", required: true },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["jenis_dokumen", "brand_id", "urutan", "peran_ttd", "nama", "jabatan", "aktif"],
    refs: [["payment_approvals", "signatory_id"]],
    sort: (a, b) =>
      String(a.jenis_dokumen).localeCompare(String(b.jenis_dokumen)) ||
      String(a.brand_id).localeCompare(String(b.brand_id)) ||
      Number(a.urutan) - Number(b.urutan),
  },
  {
    slug: "notification-templates",
    table: "notification_templates",
    title: "Template notifikasi",
    desc: "Isi pesan WA, email, dan aplikasi. Tanpa template, sistem memakai teks bawaan. Variabel ditulis {nama}.",
    fields: [
      { key: "kode", label: "Kode", type: "select", options: Object.keys(DEFAULT_TEMPLATES).map((k) => [k, k] as [string, string]), required: true },
      { key: "kanal", label: "Kanal", type: "select", options: [["aplikasi", "Aplikasi"], ["wa", "WhatsApp"], ["email", "Email"], ["semua", "Semua"]], required: true, default: "wa" },
      { key: "judul", label: "Judul", type: "text" },
      { key: "isi", label: "Isi pesan", type: "textarea", required: true },
      { key: "id_template_wa", label: "ID template WA (disetujui Meta)", type: "text" },
      { key: "aktif", label: "Aktif", type: "bool", default: true },
    ],
    list: ["kode", "kanal", "judul", "isi", "aktif"],
    refs: [],
  },
];

export function masterBySlug(slug: string) {
  return MASTERS.find((m) => m.slug === slug);
}

// ── Hak akses ──────────────────────────────────────────────────────────────

/** Super Admin mengelola semua master; Brand Approval boleh mengelola produk brand-nya. */
export function canManage(u: SessionUser, cfg: MasterConfig, brandId?: string) {
  if (can(u, "master", "K")) return true;
  if (cfg.table === "products" && hasRole(u, "brand_approval")) {
    return brandId === undefined || u.brandIds === "all" || u.brandIds.includes(brandId);
  }
  return false;
}

export function canView(u: SessionUser, cfg: MasterConfig) {
  // Tarif hanya untuk peran yang punya akses "tarif" (HR tidak).
  if (cfg.table === "rate_cards") return can(u, "tarif", "L");
  if (can(u, "master", "L")) return true;
  return cfg.table === "products" && hasRole(u, "brand_approval");
}

// ── Opsi select ────────────────────────────────────────────────────────────

export async function resolveOptions(src: OptionSource | undefined): Promise<[string, string][]> {
  if (!src) return [];
  if (Array.isArray(src)) return src;
  if (src === "brands") return (await all("brands")).map((b) => [b.id, b.nama + (b.aktif ? "" : " (nonaktif)")]);
  if (src === "platforms") return (await all("platforms")).map((b) => [b.id, b.nama + (b.aktif ? "" : " (nonaktif)")]);
  if (src === "studios") return (await all("studios")).map((b) => [b.id, b.nama + (b.aktif ? "" : " (nonaktif)")]);
  if (src === "users")
    return (await all("users"))
      .filter((x) => x.status !== "keluar")
      .sort((a, b) => a.nama_lengkap.localeCompare(b.nama_lengkap))
      .map((x) => [x.id, x.nama_lengkap]);
  return [];
}

// ── Simpan / hapus ─────────────────────────────────────────────────────────

/** Mengubah nilai form menjadi nilai baris sesuai tipe field. */
export function parseFields(cfg: MasterConfig, fd: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of cfg.fields) {
    const raw = String(fd.get(f.key) ?? "").trim();
    let v: unknown;
    switch (f.type) {
      case "bool":
        v = fd.get(f.key) === "on";
        break;
      case "number":
        if (raw === "") v = null;
        else {
          const n = Number(raw.replace(",", "."));
          if (!Number.isFinite(n)) errors.push(`${f.label} harus angka`);
          v = n;
        }
        break;
      case "list":
        v = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
        break;
      default:
        v = raw;
    }
    if (f.required && (v === "" || v === null)) errors.push(`${f.label} wajib diisi`);
    out[f.key] = v;
  }
  if (errors.length) throw new RuleError(errors.join("\n"));
  return out;
}

const dateMax = (d: string) => d || "9999-12-31";

/** Aturan khusus per tabel sebelum disimpan. */
async function validate(cfg: MasterConfig, data: Record<string, unknown>, id: string | null) {
  const others = (await all(cfg.table, { fresh: true })).filter((r) => r.id !== id) as unknown as Record<string, unknown>[];
  const dup = (key: string, label: string, scope?: string) => {
    const v = String(data[key] ?? "").trim().toLowerCase();
    if (!v) return;
    if (others.some((o) => String(o[key] ?? "").trim().toLowerCase() === v && (!scope || o[scope] === data[scope]))) {
      throw new RuleError(`${label} "${data[key]}" sudah ada.`);
    }
  };
  switch (cfg.table) {
    case "brands":
      dup("nama", "Brand");
      if (!KATEGORI_BRAND.some(([k]) => k === data.kategori)) throw new RuleError("Kategori harus Womenswear atau Menswear.");
      data.mode_kepatuhan = "";
      break;
    case "platforms":
      dup("nama", "Platform");
      dup("kode", "Kode platform");
      break;
    case "studios": {
      const lat = Number(data.lat), lng = Number(data.lng);
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) throw new RuleError("Koordinat tidak valid.");
      if (!data.radius_meter || Number(data.radius_meter) <= 0) data.radius_meter = 100;
      break;
    }
    case "products":
      dup("sku", "SKU", "brand_id");
      if (Number(data.harga_min) < 0 || Number(data.harga_max) < Number(data.harga_min)) {
        throw new RuleError("Harga termahal harus ≥ harga termurah, dan harga tidak boleh negatif.");
      }
      break;
    case "slot_templates": {
      if (data.jam_mulai === data.jam_selesai) throw new RuleError("Jam mulai dan jam selesai tidak boleh sama.");
      if (Number(data.butuh_host ?? 0) < 0 || Number(data.butuh_op ?? 0) < 0) throw new RuleError("Jumlah host/OP tidak boleh negatif.");
      if (Number(data.butuh_host ?? 0) + Number(data.butuh_op ?? 0) === 0) throw new RuleError("Slot butuh minimal satu host atau OP.");
      if (data.hari_event !== null && data.hari_event !== undefined && (Number(data.hari_event) < 0 || !Number.isInteger(Number(data.hari_event)))) {
        throw new RuleError("Hari ke- (event) harus bilangan bulat 1, 2, 3, … atau kosong.");
      }
      if ((data.skema || "reguler") === "reguler") {
        data.skema = "";
        data.hari_event = null;
      }
      break;
    }
    case "rate_cards": {
      if (Number(data.nilai) < 0) throw new RuleError("Nilai tarif tidak boleh negatif.");
      const a1 = String(data.berlaku_mulai), a2 = dateMax(String(data.berlaku_sampai ?? ""));
      if (a2 < a1) throw new RuleError("Tanggal berlaku sampai harus setelah tanggal mulai.");
      data.tier = String(data.tier ?? "");
      if (data.tier && !(data.peran === "host" && data.status_kerja === "freelance")) throw new RuleError("Tier hanya untuk tarif host freelance.");
      const clash = others.find(
        (o) =>
          o.peran === data.peran &&
          o.status_kerja === data.status_kerja &&
          String(o.brand_id ?? "") === String(data.brand_id ?? "") &&
          o.jenis_jam === data.jenis_jam &&
          String(o.tier ?? "") === data.tier &&
          String(o.berlaku_mulai) <= a2 &&
          a1 <= dateMax(String(o.berlaku_sampai ?? "")),
      );
      if (clash) {
        throw new RuleError(
          `Rentang berlaku beririsan dengan tarif lain (${clash.berlaku_mulai} s.d. ${clash.berlaku_sampai || "seterusnya"}, Rp${Number(clash.nilai).toLocaleString("id-ID")}). Isi "berlaku sampai" pada tarif lama terlebih dahulu.`,
        );
      }
      break;
    }
    case "campaigns":
      if (String(data.tgl_selesai) < String(data.tgl_mulai)) throw new RuleError("Tanggal selesai harus setelah tanggal mulai.");
      for (const s of (data.slot_tambahan as string[]) ?? []) {
        if (!/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(s)) throw new RuleError(`Format slot tambahan "${s}" salah. Contoh: 22:00-02:00`);
      }
      break;
    case "signatories":
      if (!data.nama && data.user_id) {
        const u = (await all("users")).find((x) => x.id === data.user_id);
        data.nama = u?.nama_lengkap ?? "";
      }
      if (!data.nama) throw new RuleError("Nama penandatangan wajib diisi (atau pilih akun).");
      break;
    case "notification_templates":
      dup("kode", "Template dengan kode dan kanal ini", "kanal");
      break;
  }
}

export async function saveMaster(u: SessionUser, cfg: MasterConfig, id: string | null, fd: FormData, actor: Actor) {
  const data = parseFields(cfg, fd);
  if (!canManage(u, cfg, (data.brand_id as string) || undefined)) throw new RuleError("Anda tidak punya akses untuk mengubah data ini.");
  if (id) {
    const ex = (await all(cfg.table)).find((r) => r.id === id) as unknown as Record<string, unknown> | undefined;
    if (!ex) throw new RuleError("Data tidak ditemukan.");
    if (!canManage(u, cfg, (ex.brand_id as string) || undefined)) throw new RuleError("Anda tidak punya akses untuk mengubah data ini.");
  }
  if (cfg.table === "rate_cards" && data.peran === "host" && data.status_kerja === "freelance") {
    // Spesifikasi T5–T6: tarif host freelance baru selalu aktif hari Senin. Mengubah nilai tarif
    // yang sudah berjalan tidak menimpanya: tarif lama ditutup sehari sebelum Senin itu dan
    // tarif baru dibuat, sehingga sesi lama dan bayaran yang sudah dikunci tidak berubah.
    data.berlaku_mulai = seninBerlaku(String(data.berlaku_mulai || "") || todayWib());
    if (id) {
      const ex = (await all("rate_cards", { fresh: true })).find((x) => x.id === id)!;
      if (Number(ex.nilai) !== Number(data.nilai) && ex.berlaku_mulai < String(data.berlaku_mulai)) {
        const tutup = addDays(String(data.berlaku_mulai), -1);
        await update("rate_cards", id, { berlaku_sampai: tutup }, actor, `tarif diganti mulai ${data.berlaku_mulai}`);
        await validate(cfg, data, null);
        return insert("rate_cards", data as Partial<Row<"rate_cards">>, actor);
      }
    }
  }
  await validate(cfg, data, id);
  if (id) return update(cfg.table, id, data as Partial<Row<TableName>>, actor);
  return insert(cfg.table, data as Partial<Row<TableName>>, actor);
}

/** Spesifikasi T6: tanggal berlaku tier/tarif = Senin itu sendiri, atau Senin berikutnya. */
export function seninBerlaku(date: string) {
  const m = mondayOf(date);
  return m === date ? date : addDays(m, 7);
}

/** Jumlah baris lain yang merujuk baris ini. */
export async function usageCount(cfg: MasterConfig, id: string) {
  let n = 0;
  for (const [t, col] of cfg.refs) {
    n += (await where(t, (r) => (r as unknown as Record<string, unknown>)[col] === id)).length;
  }
  return n;
}

export async function removeMaster(u: SessionUser, cfg: MasterConfig, id: string, actor: Actor) {
  const ex = (await all(cfg.table)).find((r) => r.id === id) as unknown as Record<string, unknown> | undefined;
  if (!ex) throw new RuleError("Data tidak ditemukan.");
  if (!canManage(u, cfg, (ex.brand_id as string) || undefined)) throw new RuleError("Anda tidak punya akses.");
  const used = await usageCount(cfg, id);
  if (used > 0) {
    throw new RuleError(`Data ini sudah dipakai di ${used} baris lain sehingga tidak bisa dihapus. Nonaktifkan saja supaya data lama tetap benar.`);
  }
  return softDelete(cfg.table, id, actor);
}

export async function toggleActive(u: SessionUser, cfg: MasterConfig, id: string, actor: Actor) {
  if (!cfg.fields.some((f) => f.key === "aktif")) throw new RuleError("Data ini tidak punya status aktif.");
  const ex = (await all(cfg.table)).find((r) => r.id === id) as unknown as Record<string, unknown> | undefined;
  if (!ex) throw new RuleError("Data tidak ditemukan.");
  if (!canManage(u, cfg, (ex.brand_id as string) || undefined)) throw new RuleError("Anda tidak punya akses.");
  return update(cfg.table, id, { aktif: !ex.aktif } as Partial<Row<TableName>>, actor, ex.aktif ? "nonaktifkan" : "aktifkan");
}

// ── Akun, peran, akses brand, profil, kontrak ─────────────────────────────


export const USER_STATUS: [string, string][] = [
  ["onboarding", "Onboarding"],
  ["aktif", "Aktif"],
  ["nonaktif", "Nonaktif"],
  ["keluar", "Keluar"],
];

export function validWa(wa: string) {
  return /^62\d{8,13}$/.test(wa);
}

export function validEmail(e: string) {
  return !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

export type UserInput = {
  nama_lengkap: string;
  nama_panggilan: string;
  no_wa: string;
  email: string;
  password: string;
  status: string;
  roles: RoleCode[];
  brands: string[];
  jadwalBrands: string[];
  profile: Partial<Row<"worker_profiles">> | null;
};

/** Cek duplikat WA/email terhadap akun lain. */
export async function assertUniqueContact(no_wa: string, email: string, exceptId: string | null) {
  const users = await all("users", { fresh: true });
  const others = users.filter((x) => x.id !== exceptId);
  if (no_wa && others.some((x) => normalizeWa(x.no_wa) === no_wa)) throw new RuleError(`Nomor WA ${no_wa} sudah dipakai akun lain.`);
  if (email && others.some((x) => x.email && x.email.toLowerCase() === email)) throw new RuleError(`Email ${email} sudah dipakai akun lain.`);
}

/** Menyamakan baris user_roles dan user_brand_access dengan pilihan baru. */
export async function syncAccess(userId: string, roleCodes: RoleCode[], brands: string[], jadwalBrands: string[], actor: Actor) {
  const [roles, userRoles, access] = await Promise.all([all("roles", { fresh: true }), all("user_roles", { fresh: true }), all("user_brand_access", { fresh: true })]);
  const wantRoleIds = roleCodes.map((c) => roles.find((r) => r.kode === c)?.id).filter(Boolean) as string[];
  const current = userRoles.filter((ur) => ur.user_id === userId);
  // Perubahan dikumpulkan lalu ditulis per tabel (hemat kuota Sheets).
  await insertMany("user_roles", wantRoleIds.filter((rid) => !current.some((c) => c.role_id === rid)).map((rid) => ({ user_id: userId, role_id: rid })), actor);
  const lepas = current.filter((c) => !wantRoleIds.includes(c.role_id)).map((c) => c.id);
  if (lepas.length) await updateWhere("user_roles", lepas, () => ({ deleted_at: nowIso() }), actor, "hapus");

  const curAccess = access.filter((a) => a.user_id === userId);
  await insertMany(
    "user_brand_access",
    brands.filter((b) => !curAccess.some((a) => a.brand_id === b)).map((b) => ({ user_id: userId, brand_id: b, boleh_dijadwalkan: jadwalBrands.includes(b) })),
    actor,
  );
  const ubah = new Map<string, Partial<Row<"user_brand_access">>>();
  for (const a of curAccess) {
    if (!brands.includes(a.brand_id)) ubah.set(a.id, { deleted_at: nowIso() });
    else if (a.boleh_dijadwalkan !== jadwalBrands.includes(a.brand_id)) ubah.set(a.id, { boleh_dijadwalkan: jadwalBrands.includes(a.brand_id) });
  }
  if (ubah.size) await updateWhere("user_brand_access", [...ubah.keys()], (r) => ubah.get(r.id) ?? null, actor);
}

export async function upsertProfile(userId: string, profile: Partial<Row<"worker_profiles">>, actor: Actor) {
  // Spesifikasi H5: setiap host/OP wajib berstatus karyawan (inhouse) atau freelance.
  if (profile.status_kerja !== undefined && !["freelance", "inhouse"].includes(profile.status_kerja)) throw new RuleError("Status kerja wajib dipilih: karyawan atau freelance.");
  const ex = (await all("worker_profiles", { fresh: true })).find((p) => p.user_id === userId);
  const { id: _id, ...rest } = profile;
  void _id;
  if (ex) return update("worker_profiles", ex.id, rest, actor);
  return insert("worker_profiles", { ...rest, user_id: userId }, actor);
}

export async function saveUser(u: SessionUser, id: string | null, input: UserInput, actor: Actor) {
  if (!can(u, "master", "K")) throw new RuleError("Hanya Super Admin yang bisa mengelola akun.");
  const no_wa = normalizeWa(input.no_wa);
  const email = input.email.trim().toLowerCase();
  const errors: string[] = [];
  if (!input.nama_lengkap.trim()) errors.push("Nama lengkap wajib diisi.");
  if (!validWa(no_wa)) errors.push("Nomor WA tidak valid (contoh 0812xxxxxxx).");
  if (!validEmail(email)) errors.push("Format email salah.");
  if (input.password && input.password.length < 8) errors.push("Password minimal 8 karakter.");
  if (!USER_STATUS.some(([k]) => k === input.status)) errors.push("Status tidak valid.");
  const badRoles = input.roles.filter((r) => !ROLE_CODES.includes(r));
  if (badRoles.length) errors.push(`Peran tidak dikenal: ${badRoles.join(", ")}`);
  if (id === u.id && u.roles.includes("super_admin") && !input.roles.includes("super_admin")) {
    errors.push("Anda tidak bisa mencabut peran Super Admin dari akun sendiri.");
  }
  if (errors.length) throw new RuleError(errors.join("\n"));
  await assertUniqueContact(no_wa, email, id);

  const base: Partial<Row<"users">> = {
    nama_lengkap: input.nama_lengkap.trim(),
    nama_panggilan: input.nama_panggilan.trim() || input.nama_lengkap.trim().split(" ")[0],
    no_wa,
    email,
    status: input.status,
  };
  if (input.password) base.password_hash = await hashPassword(input.password);
  const user = id ? await update("users", id, base, actor) : await insert("users", base, actor);
  await syncAccess(user.id, input.roles, input.brands, input.jadwalBrands, actor);
  if (input.profile) await upsertProfile(user.id, input.profile, actor);
  return user;
}

/** Revisi #19: tambah tier fee host freelance dengan tanggal berlaku (riwayat tidak ditimpa). */
export async function addTier(u: SessionUser, userId: string, data: { tier: string; berlaku_mulai: string; catatan: string }, actor: Actor) {
  if (!canSetTier(u)) throw new RuleError("Hanya Koordinator, HR, atau Super Admin yang bisa mengatur tier fee.");
  if (!TIER_OPTS.some(([k]) => k === data.tier)) throw new RuleError("Pilih Tier 1, 2, atau 3.");
  // Spesifikasi T6: kosong → Senin berikutnya; selain Senin digeser ke Senin berikutnya.
  if (data.berlaku_mulai && !/^\d{4}-\d{2}-\d{2}$/.test(data.berlaku_mulai)) throw new RuleError("Format tanggal berlaku salah.");
  data = { ...data, berlaku_mulai: seninBerlaku(data.berlaku_mulai || addDays(todayWib(), 1)) };
  const p = (await all("worker_profiles", { fresh: true })).find((x) => x.user_id === userId);
  if (!p || p.jenis !== "host" || p.status_kerja !== "freelance") throw new RuleError("Tier fee hanya untuk host freelance.");
  const same = (await all("worker_tiers", { fresh: true })).find((t) => t.user_id === userId && t.berlaku_mulai === data.berlaku_mulai);
  if (same) return update("worker_tiers", same.id, { tier: data.tier, catatan: data.catatan }, actor);
  return insert("worker_tiers", { user_id: userId, ...data }, actor);
}

export function canSetTier(u: SessionUser) {
  return can(u, "master", "K") || hasRole(u, "hr", "koordinator");
}

export async function removeTier(u: SessionUser, id: string, actor: Actor) {
  if (!canSetTier(u)) throw new RuleError("Hanya Koordinator, HR, atau Super Admin yang bisa mengatur tier fee.");
  return softDelete("worker_tiers", id, actor);
}

export async function saveContract(u: SessionUser, userId: string, id: string | null, data: Partial<Row<"contracts">>, actor: Actor) {
  if (!can(u, "master", "K") && !hasRole(u, "hr")) throw new RuleError("Hanya Super Admin atau HR yang bisa mengelola kontrak.");
  if (!data.mulai) throw new RuleError("Tanggal mulai wajib diisi.");
  if (data.selesai && data.selesai < data.mulai) throw new RuleError("Tanggal selesai harus setelah tanggal mulai.");
  if (id) return update("contracts", id, data, actor);
  return insert("contracts", { ...data, user_id: userId }, actor);
}
