import "server-only";
import { Actor, all, insert, insertMany, Row, update } from "../db";
import { RoleCode } from "../rbac";
import { DEFAULT_SETTINGS, getSettings, setSetting } from "../settings";

/**
 * Data awal sesuai dokumen PRD "Sistem Host Live Terintegrasi" (bagian peran &
 * akun awal, template slot M3, mesin tarif M8, dan template PDF pembayaran).
 *
 * Dijalankan Super Admin dari menu Data Master (bukan oleh developer), dan
 * aman diulang: baris yang sudah ada (berdasarkan nama/kunci) dilewati.
 *
 * Yang tidak ada di dokumen sengaja dikosongkan untuk dilengkapi Super Admin:
 * nomor WA, email, dan password akun; koordinat studio; produk; pemetaan
 * brand untuk host in-house dan freelance.
 */

type Person = { nama: string; roles: RoleCode[]; brands: "semua" | string[]; profil?: { jenis: "host" | "op"; status_kerja: "inhouse" | "freelance" }; jabatan?: string };

const BRANDS = [
  { nama: "Heylocal", kategori: "womenswear", mode_kepatuhan: "" },
  { nama: "Boonaboo", kategori: "womenswear", mode_kepatuhan: "" },
  { nama: "Heymale", kategori: "menswear", mode_kepatuhan: "" },
];

const PLATFORMS = [
  { nama: "TikTok Shop", kode: "tiktok", aturan_khusus: "Dilarang mirroring dan suara AI; aturan harga coret" },
  { nama: "Shopee", kode: "shopee", aturan_khusus: "Host wajib tampil dan berbahasa Indonesia; dilarang mirroring" },
];

const ALL3 = ["Heylocal", "Boonaboo", "Heymale"];

const PEOPLE: Person[] = [
  { nama: "Bayu Bramantyo", roles: ["manager", "signatory"], brands: "semua", jabatan: "Online Commercial Manager" },
  { nama: "Aufa", roles: ["brand_approval"], brands: ["Heylocal"] },
  { nama: "Muhammad Fauzan Pratama", roles: ["koordinator", "signatory"], brands: "semua", jabatan: "Marketplace Specialist" },
  // Host in-house ("brand masing-masing" — pemetaan brand belum ada di dokumen)
  ...["Fatima", "April", "Putri", "Cella", "Akbar"].map((nama): Person => ({ nama, roles: ["host_inhouse"], brands: ALL3, profil: { jenis: "host", status_kerja: "inhouse" } })),
  // Host freelance ("brand yang diizinkan")
  ...["Sakinah", "Asya", "Rivanka", "Najwa", "Alya", "Asih", "Deeba", "Hera"].map((nama): Person => ({ nama, roles: ["host_freelance"], brands: ALL3, profil: { jenis: "host", status_kerja: "freelance" } })),
  // Maulida: host dan OP (contoh multi-peran di PRD)
  { nama: "Maulida", roles: ["host_freelance", "op_freelance"], brands: ALL3, profil: { jenis: "host", status_kerja: "freelance" } },
  // OP hanya di Heylocal
  ...["Rafly", "Ayu", "Dea"].map((nama): Person => ({ nama, roles: ["op_inhouse"], brands: ["Heylocal"], profil: { jenis: "op", status_kerja: "inhouse" } })),
  { nama: "Ardhita", roles: ["op_freelance"], brands: ["Heylocal"], profil: { jenis: "op", status_kerja: "freelance" } },
  // Penandatangan
  { nama: "Fitri Amadea", roles: ["signatory"], brands: "semua", jabatan: "Business Manager" },
  { nama: "Vemdia Garlisha Rasnadiputri", roles: ["signatory"], brands: "semua", jabatan: "HR General Manager" },
  { nama: "Aldila Septiadi", roles: ["signatory"], brands: "semua", jabatan: "Chief Financial & Strategy Officer" },
  { nama: "Adrian Gilrandy", roles: ["signatory"], brands: "semua", jabatan: "Direktur PT AGA" },
  { nama: "Dennis Wibisono Putro", roles: ["signatory"], brands: ["Heymale"], jabatan: "" },
];

/** Form Pengajuan Pembayaran Host & OP (PRD M8, template 1). */
const SIGN_FORM: [number, string, string, string][] = [
  [1, "diajukan", "Muhammad Fauzan Pratama", "Marketplace Specialist"],
  [2, "disetujui", "Bayu Bramantyo", "Online Commercial Manager"],
  [3, "disetujui", "Fitri Amadea", "Business Manager"],
  [4, "diketahui", "Vemdia Garlisha Rasnadiputri", "HR General Manager"],
  [5, "diketahui", "Aldila Septiadi", "Chief Financial & Strategy Officer"],
  [6, "diketahui", "Adrian Gilrandy", "Direktur PT AGA"],
];
/** Internal Memo petty cash (PRD M8, template 2). */
const SIGN_MEMO: [number, string, string, string][] = [
  [1, "diajukan", "Bayu Bramantyo", "Project Manager"],
  [2, "disetujui", "Aldila Septiadi", "Chief Finance Officer"],
];

/** Tarif berlaku saat ini (PRD M8, "Komponen yang dihitung"). */
const RATES: { peran: string; status_kerja: string; jenis_jam: string; satuan: string; nilai: number; tier?: string }[] = [
  { peran: "host", status_kerja: "freelance", jenis_jam: "reguler", satuan: "jam", nilai: 75000 },
  // Spesifikasi T3: Tier 1 Rp50.000, Tier 2 Rp60.000, Tier 3 Rp75.000 (tanpa tier = Rp75.000 di atas).
  { peran: "host", status_kerja: "freelance", jenis_jam: "reguler", satuan: "jam", nilai: 50000, tier: "1" },
  { peran: "host", status_kerja: "freelance", jenis_jam: "reguler", satuan: "jam", nilai: 60000, tier: "2" },
  { peran: "host", status_kerja: "freelance", jenis_jam: "reguler", satuan: "jam", nilai: 75000, tier: "3" },
  { peran: "op", status_kerja: "freelance", jenis_jam: "reguler", satuan: "jam", nilai: 40000 },
  ...(["host", "op"] as const).flatMap((peran) => [
    { peran, status_kerja: "inhouse", jenis_jam: "lembur_reguler", satuan: "jam", nilai: 30000 },
    { peran, status_kerja: "inhouse", jenis_jam: "lembur_additional", satuan: "jam", nilai: 55000 },
    { peran, status_kerja: "freelance", jenis_jam: "transport", satuan: "hari", nilai: 50000 },
    { peran, status_kerja: "inhouse", jenis_jam: "transport", satuan: "hari", nilai: 50000 },
  ]),
];

/** Template slot (PRD M3, "Data yang diinput"). */
function slotPlan(brand: string): { platform: "tiktok" | "shopee"; mulai: string; selesai: string; op: number }[] {
  if (brand === "Heylocal") {
    // 08–11, 13–15, 16–18, 19–21 per platform; OP hanya di Heylocal
    const jam = [["08:00", "11:00"], ["13:00", "15:00"], ["16:00", "18:00"], ["19:00", "21:00"]];
    return (["tiktok", "shopee"] as const).flatMap((platform) => jam.map(([mulai, selesai]) => ({ platform, mulai, selesai, op: 1 })));
  }
  if (brand === "Boonaboo") {
    // 6 sesi × 2 jam bergantian antar platform (jam persisnya belum ada di dokumen)
    const jam = [["08:00", "10:00"], ["10:00", "12:00"], ["13:00", "15:00"], ["15:00", "17:00"], ["19:00", "21:00"], ["21:00", "23:00"]];
    return jam.map(([mulai, selesai], i) => ({ platform: i % 2 === 0 ? "tiktok" : "shopee", mulai, selesai, op: 0 }));
  }
  // Heymale: Shopee saja (jam persisnya belum ada di dokumen; mengikuti pola Heylocal)
  return [["08:00", "11:00"], ["13:00", "15:00"], ["16:00", "18:00"], ["19:00", "21:00"]].map(([mulai, selesai]) => ({ platform: "shopee", mulai, selesai, op: 0 }));
}

/**
 * Template skema event (Dokumen Revisi poin 10.2–10.3, dari sheet Payday Desember 2026).
 * Twindate (double_date) memakai jam Payday hari ke-1 tiap brand sampai jam
 * khususnya dikirim tim; ubah di Data Master → Template slot bila berbeda.
 *   [platform, mulai, selesai, butuh_host, butuh_op]
 */
type EvSlot = ["tiktok" | "shopee", string, string, number, number];
const both = (jam: [string, string][], op: number): EvSlot[] =>
  jam.flatMap(([a, b]) => (["shopee", "tiktok"] as const).map((p): EvSlot => [p, a, b, 1, op]));
const HEYLOCAL_PAYDAY_1 = both([["23:30", "02:00"], ["09:00", "11:00"], ["11:00", "13:00"], ["13:00", "15:00"], ["15:00", "18:00"], ["18:00", "20:00"], ["20:00", "22:00"], ["22:00", "00:00"]], 1);
const HEYLOCAL_PAYDAY_2 = both([["08:00", "11:00"], ["13:00", "15:00"], ["16:00", "18:00"], ["19:00", "22:00"]], 1);
const BOONABOO_PAYDAY_2: EvSlot[] = [
  ["shopee", "08:00", "11:00", 1, 0], ["tiktok", "11:00", "14:00", 1, 0], ["shopee", "14:00", "17:00", 2, 0],
  ["tiktok", "17:00", "18:00", 1, 0], ["shopee", "19:00", "22:00", 1, 0],
];
const BOONABOO_PAYDAY_1: EvSlot[] = [["shopee", "23:30", "02:00", 1, 0], ...BOONABOO_PAYDAY_2];
const HEYMALE_PAYDAY: EvSlot[] = (
  [["23:30", "02:00"], ["12:00", "16:00"], ["13:00", "16:00"], ["13:30", "17:30"], ["12:00", "17:00"], ["16:30", "20:30"], ["17:30", "20:30"], ["18:00", "22:00"], ["18:00", "22:00"], ["19:00", "22:00"]] as [string, string][]
).map(([a, b]): EvSlot => ["shopee", a, b, 1, 0]);

/** brand → daftar [skema, hari_event (null = setiap hari event), slot] */
const EVENT_TEMPLATES: Record<string, [string, number | null, EvSlot[]][]> = {
  Heylocal: [["payday", 1, HEYLOCAL_PAYDAY_1], ["payday", 2, HEYLOCAL_PAYDAY_2], ["double_date", null, HEYLOCAL_PAYDAY_1]],
  Boonaboo: [["payday", 1, BOONABOO_PAYDAY_1], ["payday", 2, BOONABOO_PAYDAY_2], ["double_date", null, BOONABOO_PAYDAY_1]],
  Heymale: [["payday", null, HEYMALE_PAYDAY], ["double_date", null, HEYMALE_PAYDAY]],
};

export type InitialDataResult = { dibuat: Record<string, number>; catatan: string[] };

export async function loadInitialData(actor: Actor): Promise<InitialDataResult> {
  const dibuat: Record<string, number> = {};
  const add = (k: string, n: number) => n && (dibuat[k] = (dibuat[k] ?? 0) + n);
  const catatan: string[] = [];
  const norm = (s: string) => s.trim().toLowerCase();

  // Brand dan platform
  const brands0 = await all("brands", { fresh: true });
  const newBrands = BRANDS.filter((b) => !brands0.some((x) => norm(x.nama) === norm(b.nama)));
  add("brand", (await insertMany("brands", newBrands.map((b) => ({ ...b, logo_url: "", aktif: true })), actor)).length);
  const brands = await all("brands", { fresh: true });
  const brandId = (nama: string) => brands.find((b) => norm(b.nama) === norm(nama))!.id;

  const pl0 = await all("platforms", { fresh: true });
  const newPl = PLATFORMS.filter((p) => !pl0.some((x) => norm(x.kode) === p.kode || norm(x.nama) === norm(p.nama)));
  add("platform", (await insertMany("platforms", newPl.map((p) => ({ ...p, aktif: true })), actor)).length);
  const platforms = await all("platforms", { fresh: true });
  const platformId = (kode: string) => platforms.find((p) => norm(p.kode) === kode || norm(p.nama).includes(kode))!.id;

  // Studio: alamat dan koordinat belum ada di dokumen
  let studios = await all("studios", { fresh: true });
  if (!studios.length) {
    await insert("studios", { nama: "Studio Utama", alamat: "", lat: null, lng: null, radius_meter: 100, aktif: true }, actor);
    add("studio", 1);
    studios = await all("studios", { fresh: true });
  }
  const studioId = studios[0].id;

  // Akun, peran, akses brand, profil
  const [roles, users0, userRoles0, access0, profiles0] = await Promise.all([
    all("roles", { fresh: true }), all("users", { fresh: true }), all("user_roles", { fresh: true }),
    all("user_brand_access", { fresh: true }), all("worker_profiles", { fresh: true }),
  ]);
  const roleId = (c: RoleCode) => roles.find((r) => r.kode === c)?.id;
  // Ditulis berkelompok (satu tulis per tabel) supaya tidak menabrak kuota Sheets API.
  const missing = PEOPLE.filter((p) => !users0.some((x) => norm(x.nama_lengkap) === norm(p.nama)));
  const created = await insertMany(
    "users",
    missing.map((p) => ({ nama_lengkap: p.nama, nama_panggilan: p.nama.split(" ")[0], no_wa: "", email: "", password_hash: "", status: "aktif" })),
    actor,
  );
  add("akun", created.length);
  const allUsers = [...users0, ...created];
  const userIds: Record<string, string> = Object.fromEntries(
    PEOPLE.map((p) => [p.nama, allUsers.find((x) => norm(x.nama_lengkap) === norm(p.nama))!.id]),
  );
  const roleRows: Partial<Row<"user_roles">>[] = [];
  const accessRows: Partial<Row<"user_brand_access">>[] = [];
  const profileRows: Partial<Row<"worker_profiles">>[] = [];
  for (const p of PEOPLE) {
    const uid = userIds[p.nama];
    const haveRoles = userRoles0.filter((r) => r.user_id === uid).map((r) => r.role_id);
    for (const rid of p.roles.map(roleId)) if (rid && !haveRoles.includes(rid)) roleRows.push({ user_id: uid, role_id: rid });
    if (p.brands !== "semua") {
      const haveB = access0.filter((a) => a.user_id === uid).map((a) => a.brand_id);
      for (const bid of p.brands.map(brandId)) if (!haveB.includes(bid)) accessRows.push({ user_id: uid, brand_id: bid, boleh_dijadwalkan: !!p.profil });
    }
    if (p.profil && !profiles0.some((x) => x.user_id === uid)) {
      profileRows.push({ user_id: uid, jenis: p.profil.jenis, status_kerja: p.profil.status_kerja, jenis_kelamin: "", bank: "", no_rekening: "", nama_rekening: p.nama });
    }
  }
  add("peran", (await insertMany("user_roles", roleRows, actor)).length);
  add("akses brand", (await insertMany("user_brand_access", accessRows, actor)).length);
  add("profil", (await insertMany("worker_profiles", profileRows, actor)).length);

  // Tarif
  const rates0 = await all("rate_cards", { fresh: true });
  const newRates = RATES.filter((r) => !rates0.some((x) => x.peran === r.peran && x.status_kerja === r.status_kerja && x.jenis_jam === r.jenis_jam && !x.brand_id && (x.tier ?? "") === (r.tier ?? "")));
  add("tarif", (await insertMany("rate_cards", newRates.map((r) => ({ ...r, tier: r.tier ?? "", brand_id: "", berlaku_mulai: "2026-01-01", berlaku_sampai: "" })), actor)).length);
  // Data awal versi lama membalik urutan tier (Tier 1 Rp75.000, Tier 3 Rp50.000). Selama belum ada
  // host yang diberi tier, perbaiki di tempat; kalau sudah ada, biarkan dan beri catatan.
  const tierLama = rates0.filter((x) => x.peran === "host" && x.status_kerja === "freelance" && x.jenis_jam === "reguler" && !x.brand_id && x.berlaku_mulai === "2026-01-01" && ((x.tier === "1" && x.nilai === 75000) || (x.tier === "3" && x.nilai === 50000)));
  // Jawaban rekap 31 Des no. 7: 18 libur nasional 2027 ditambahkan ke daftar yang sudah tersimpan.
  {
    const simpan = (await getSettings()).libur_nasional || "[]";
    let kini: string[] = [];
    try { kini = JSON.parse(simpan) as string[]; } catch { kini = []; }
    const baru = (JSON.parse(DEFAULT_SETTINGS.libur_nasional.nilai) as string[]).filter((t) => !kini.includes(t));
    if (baru.length) {
      await setSetting("libur_nasional", JSON.stringify([...kini, ...baru].sort()), actor);
      add("libur nasional", baru.length);
    }
  }
  if (tierLama.length) {
    const dipakai = (await all("worker_tiers", { fresh: true })).some((t) => t.tier === "1" || t.tier === "3");
    if (dipakai) catatan.push("Tarif Tier 1/Tier 3 masih urutan lama (Tier 1 Rp75.000, Tier 3 Rp50.000) dan sudah dipakai host; ubah di Data Master → Rate card bila perlu.");
    else for (const x of tierLama) await update("rate_cards", x.id, { nilai: x.tier === "1" ? 50000 : 75000 }, actor, "perbaiki urutan tier (spesifikasi T3)");
  }

  // Penandatangan
  const sig0 = await all("signatories", { fresh: true });
  const sigRows: Partial<Row<"signatories">>[] = [];
  const pushSig = (jenis: string, brand: string, list: [number, string, string, string][]) => {
    for (const [urutan, peran_ttd, nama, jabatan] of list) {
      if (sig0.some((s) => s.jenis_dokumen === jenis && s.brand_id === brand && s.urutan === urutan)) continue;
      sigRows.push({ jenis_dokumen: jenis, brand_id: brand, urutan, peran_ttd, user_id: userIds[nama] ?? "", nama, jabatan, aktif: true });
    }
  };
  pushSig("form_pembayaran", "", SIGN_FORM);
  pushSig("internal_memo", "", SIGN_MEMO);
  // Heymale: penandatangan mengikuti master data (Dennis Wibisono Putro). Posisinya
  // belum dirinci di dokumen; dipasang menggantikan Business Manager.
  pushSig("form_pembayaran", brandId("Heymale"), SIGN_FORM.map(([u, p, n, j]) => (u === 3 ? [u, p, "Dennis Wibisono Putro", ""] : [u, p, n, j]) as [number, string, string, string]));
  add("penandatangan", (await insertMany("signatories", sigRows, actor)).length);

  // Template slot (setiap hari, Senin–Minggu)
  const tpl0 = await all("slot_templates", { fresh: true });
  const tplRows: Partial<Row<"slot_templates">>[] = [];
  for (const b of BRANDS) {
    const bid = brandId(b.nama);
    if (tpl0.some((t) => t.brand_id === bid)) continue;
    for (let hari = 0; hari < 7; hari++) {
      for (const s of slotPlan(b.nama)) {
        tplRows.push({ brand_id: bid, platform_id: platformId(s.platform), studio_id: studioId, hari, jam_mulai: s.mulai, jam_selesai: s.selesai, butuh_host: 1, butuh_op: s.op, aktif: true });
      }
    }
  }
  add("template slot", (await insertMany("slot_templates", tplRows, actor)).length);

  // Template skema Payday/Twindate per brand (poin 10). Dilewati per brand+skema yang sudah punya template.
  const evRows: Partial<Row<"slot_templates">>[] = [];
  for (const [nama, list] of Object.entries(EVENT_TEMPLATES)) {
    const bid = brandId(nama);
    if (!bid) continue;
    for (const [skema, hari_event, slots] of list) {
      if (tpl0.some((t) => t.brand_id === bid && t.skema === skema)) continue;
      for (const [pl, mulai, selesai, host, op] of slots) {
        evRows.push({ brand_id: bid, skema, hari_event, platform_id: platformId(pl), studio_id: studioId, hari: null, jam_mulai: mulai, jam_selesai: selesai, butuh_host: host, butuh_op: op, aktif: true });
      }
    }
  }
  add("template slot Payday/Twindate", (await insertMany("slot_templates", evRows, actor)).length);

  // Kalender kampanye: Ramadan 2027 (perkiraan PRD: mulai 8 Feb, Idulfitri 9–10 Mar)
  const camp0 = await all("campaigns", { fresh: true });
  if (!camp0.some((c) => c.jenis === "ramadan" && c.tgl_mulai.startsWith("2027"))) {
    await insert("campaigns", { nama: "Ramadan 2027", jenis: "ramadan", tgl_mulai: "2027-02-08", tgl_selesai: "2027-03-08", slot_tambahan: ["22:00-02:00"], transport_aktif: true }, actor);
    add("kampanye", 1);
  }

  if (!camp0.some((c) => c.jenis === "payday" && c.tgl_mulai <= "2026-12-25" && "2026-12-25" <= (c.tgl_selesai || c.tgl_mulai))) {
    await insert("campaigns", { nama: "Payday Desember 2026", jenis: "payday", tgl_mulai: "2026-12-25", tgl_selesai: "2026-12-26", slot_tambahan: [], transport_aktif: true }, actor);
    add("kampanye", 1);
  }

  return {
    dibuat,
    catatan: [
      ...catatan,
      "Akun dibuat tanpa nomor WA, email, dan password. Lengkapi di Data Master → Akun & peran supaya mereka bisa login.",
      "Alamat dan titik lokasi Studio Utama belum ada di dokumen. Isi di Data Master → Studio; tanpa koordinat, absen tidak dicek radiusnya.",
      "Host in-house dan freelance sementara diberi akses ketiga brand. Sesuaikan dengan brand yang benar-benar mereka pegang.",
      "Brand Approval Boonaboo dan Heymale belum ditentukan di dokumen; Aufa sementara hanya untuk Heylocal.",
      "Jam template Boonaboo (6 sesi × 2 jam bergantian) dan Heymale (Shopee saja) adalah usulan; jam pastinya tidak ada di dokumen.",
      "Jabatan Dennis Wibisono Putro dan posisinya di form Heymale belum dirinci; sementara menggantikan Business Manager.",
      "Produk belum ada di dokumen; impor lewat Data Master → Impor Excel.",
      "Template Payday mengikuti sheet Payday Desember 2026 (Heylocal & Boonaboo: hari ke-1 dan ke-2 berbeda; Heymale: satu daftar untuk setiap hari Payday). Template Twindate sementara sama dengan Payday hari ke-1; ubah di Data Master → Template slot bila jamnya berbeda.",
      "Kalender kampanye berlaku untuk semua brand. Payday Heymale di sheet jatuh 26–27 Des, berbeda dari Heylocal/Boonaboo (25–26 Des); sesuaikan tanggal di Kalender kampanye bila perlu. Tambahkan juga tanggal Twindate (jenis Twindate) di sana.",
    ],
  };
}
