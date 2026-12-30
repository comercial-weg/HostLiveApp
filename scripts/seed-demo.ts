/**
 * Data contoh untuk uji coba lokal. BUKAN untuk produksi: di produksi semua
 * data master diinput Super Admin dari menu Data Master (PRD M0).
 *
 *   npm run seed:demo          # database lokal .data/
 *   npm run seed:demo -- --force   # juga ke Google Sheets (hati-hati)
 *
 * Semua akun demo memakai password: demo1234
 */
import { all, insert, insertMany } from "../src/lib/db";
import { driverKind } from "../src/lib/db/driver";
import { bootstrap } from "../src/lib/bootstrap";
import bcrypt from "bcryptjs";
import { encrypt } from "../src/lib/crypto";
import { RoleCode } from "../src/lib/rbac";

async function main() {
  if (driverKind() === "sheets" && !process.argv.includes("--force")) {
    console.error("Driver = Google Sheets. Tambahkan --force jika benar-benar ingin mengisi data demo ke spreadsheet.");
    process.exit(1);
  }
  await bootstrap();
  if ((await all("users", { includeDeleted: true })).length) {
    console.error("Database sudah berisi user. Hapus folder .data/ dulu untuk seed ulang.");
    process.exit(1);
  }
  const roles = await all("roles", { fresh: true });
  const roleId = (c: RoleCode) => roles.find((r) => r.kode === c)!.id;

  const [heylocal, boonaboo, heymale] = await insertMany("brands", [
    { nama: "Heylocal", kategori: "womenswear", mode_kepatuhan: "", aktif: true },
    { nama: "Boonaboo", kategori: "womenswear", mode_kepatuhan: "", aktif: true },
    { nama: "Heymale", kategori: "menswear", mode_kepatuhan: "", aktif: true },
  ], null);
  const [tiktok, shopee] = await insertMany("platforms", [
    { nama: "TikTok Shop", kode: "tiktok", aturan_khusus: "Dilarang mirroring dan suara AI", aktif: true },
    { nama: "Shopee", kode: "shopee", aturan_khusus: "Host wajib tampil dan berbahasa Indonesia", aktif: true },
  ], null);
  const [studio] = await insertMany("studios", [
    { nama: "Studio Utama", alamat: "Jakarta Selatan", lat: -6.2607, lng: 106.7816, radius_meter: 100, aktif: true },
  ], null);

  const pw = await bcrypt.hash("demo1234", 10);
  const people: { nama: string; wa: string; email: string; roles: RoleCode[]; brands?: string[]; profile?: { jenis: string; status_kerja: string; jk: string } }[] = [
    { nama: "Admin Demo", wa: "6281100000001", email: "admin@demo.local", roles: ["super_admin"] },
    { nama: "Manager Demo", wa: "6281100000002", email: "manager@demo.local", roles: ["manager", "signatory"] },
    { nama: "Brand Approval Heylocal", wa: "6281100000003", email: "brand@demo.local", roles: ["brand_approval"], brands: [heylocal.id] },
    { nama: "Koordinator Demo", wa: "6281100000004", email: "koordinator@demo.local", roles: ["koordinator"] },
    { nama: "Finance Demo", wa: "6281100000005", email: "finance@demo.local", roles: ["finance"] },
    { nama: "HR Demo", wa: "6281100000006", email: "hr@demo.local", roles: ["hr"] },
    { nama: "Host Inhouse Satu", wa: "6281100000011", email: "", roles: ["host_inhouse"], brands: [heylocal.id], profile: { jenis: "host", status_kerja: "inhouse", jk: "P" } },
    { nama: "Host Freelance Satu", wa: "6281100000012", email: "", roles: ["host_freelance"], brands: [heylocal.id, boonaboo.id], profile: { jenis: "host", status_kerja: "freelance", jk: "P" } },
    { nama: "Host Freelance Dua", wa: "6281100000013", email: "", roles: ["host_freelance"], brands: [heylocal.id, heymale.id], profile: { jenis: "host", status_kerja: "freelance", jk: "L" } },
    { nama: "OP Inhouse Satu", wa: "6281100000021", email: "", roles: ["op_inhouse"], brands: [heylocal.id], profile: { jenis: "op", status_kerja: "inhouse", jk: "L" } },
    { nama: "OP Freelance Satu", wa: "6281100000022", email: "", roles: ["op_freelance"], brands: [heylocal.id], profile: { jenis: "op", status_kerja: "freelance", jk: "P" } },
  ];
  const users: Record<string, string> = {};
  for (const p of people) {
    const u = await insert("users", { nama_lengkap: p.nama, nama_panggilan: p.nama.split(" ").slice(0, 2).join(" "), no_wa: p.wa, email: p.email, password_hash: pw, status: "aktif" }, null);
    users[p.nama] = u.id;
    await insertMany("user_roles", p.roles.map((r) => ({ user_id: u.id, role_id: roleId(r) })), null);
    await insertMany("user_brand_access", (p.brands ?? []).map((b) => ({ user_id: u.id, brand_id: b, boleh_dijadwalkan: true })), null);
    if (p.profile) {
      await insert("worker_profiles", { user_id: u.id, jenis: p.profile.jenis, status_kerja: p.profile.status_kerja, jenis_kelamin: p.profile.jk, bank: "BCA", no_rekening: encrypt("1234567890"), nama_rekening: p.nama }, null);
      await insert("contracts", { user_id: u.id, jenis: p.profile.status_kerja === "inhouse" ? "pkwt" : "freelance", brand_ids: p.brands ?? [], mulai: "2026-01-01", selesai: "2027-12-31", status: "aktif" }, null);
      for (const b of p.brands ?? []) await insert("certifications", { user_id: u.id, brand_id: b, diterbitkan_at: new Date().toISOString(), berlaku_sampai: "2027-12-31", status: "aktif" }, null);
    }
  }

  await insertMany("rate_cards", [
    { peran: "host", status_kerja: "freelance", brand_id: "", jenis_jam: "reguler", satuan: "jam", nilai: 75000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" },
    ...([["1", 75000], ["2", 60000], ["3", 50000]] as const).map(([tier, nilai]) => ({ peran: "host", status_kerja: "freelance", brand_id: "", jenis_jam: "reguler", satuan: "jam", nilai, tier, berlaku_mulai: "2026-01-01", berlaku_sampai: "" })),
    { peran: "op", status_kerja: "freelance", brand_id: "", jenis_jam: "reguler", satuan: "jam", nilai: 40000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" },
    { peran: "host", status_kerja: "inhouse", brand_id: "", jenis_jam: "lembur_reguler", satuan: "jam", nilai: 30000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" },
    { peran: "op", status_kerja: "inhouse", brand_id: "", jenis_jam: "lembur_reguler", satuan: "jam", nilai: 30000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" },
    { peran: "host", status_kerja: "inhouse", brand_id: "", jenis_jam: "lembur_additional", satuan: "jam", nilai: 55000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" },
    { peran: "op", status_kerja: "inhouse", brand_id: "", jenis_jam: "lembur_additional", satuan: "jam", nilai: 55000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" },
    ...(["host", "op"] as const).flatMap((peran) => (["freelance", "inhouse"] as const).map((status_kerja) => ({ peran, status_kerja, brand_id: "", jenis_jam: "transport", satuan: "hari", nilai: 50000, berlaku_mulai: "2026-01-01", berlaku_sampai: "" }))),
  ], null);

  const slots = [["08:00", "11:00"], ["13:00", "15:00"], ["16:00", "18:00"], ["19:00", "21:00"]];
  const templates = [];
  for (let hari = 1; hari <= 7; hari++) {
    for (const [a, b] of slots) {
      for (const pl of [tiktok, shopee]) templates.push({ brand_id: heylocal.id, platform_id: pl.id, studio_id: studio.id, hari: hari % 7, jam_mulai: a, jam_selesai: b, butuh_host: 1, butuh_op: 1, aktif: true });
    }
    for (const [a, b] of [["09:00", "11:00"], ["19:00", "21:00"]]) templates.push({ brand_id: boonaboo.id, platform_id: tiktok.id, studio_id: studio.id, hari: hari % 7, jam_mulai: a, jam_selesai: b, butuh_host: 1, butuh_op: 0, aktif: true });
    templates.push({ brand_id: heymale.id, platform_id: shopee.id, studio_id: studio.id, hari: hari % 7, jam_mulai: "19:00", jam_selesai: "21:00", butuh_host: 1, butuh_op: 0, aktif: true });
  }
  // Skema event (poin 10): Heylocal Payday hari ke-1 rapat 8 sesi, hari ke-2 berbeda lagi; Twindate 12.12.
  const tplEvent = (skema: string, hari_event: number | null, jam: string[][], op = 1) =>
    jam.flatMap(([a, b]) => [tiktok, shopee].map((pl) => ({ brand_id: heylocal.id, skema, hari_event, platform_id: pl.id, studio_id: studio.id, hari: null, jam_mulai: a, jam_selesai: b, butuh_host: 1, butuh_op: op, aktif: true })));
  templates.push(
    ...tplEvent("payday", 1, [["23:30", "02:00"], ["09:00", "11:00"], ["11:00", "13:00"], ["13:00", "15:00"], ["15:00", "18:00"], ["18:00", "20:00"], ["20:00", "22:00"], ["22:00", "00:00"]]),
    ...tplEvent("payday", 2, [["08:00", "11:00"], ["13:00", "15:00"], ["16:00", "18:00"], ["19:00", "22:00"]]),
    ...tplEvent("double_date", null, [["00:00", "02:00"], ["08:00", "11:00"], ["13:00", "15:00"], ["16:00", "18:00"], ["19:00", "22:00"]]),
  );
  await insertMany("slot_templates", templates, null);
  await insertMany("campaigns", [
    { nama: "Payday Desember 2026", jenis: "payday", tgl_mulai: "2026-12-25", tgl_selesai: "2026-12-26", slot_tambahan: [], transport_aktif: true },
    { nama: "Twindate 1.1", jenis: "double_date", tgl_mulai: "2027-01-01", tgl_selesai: "2027-01-01", slot_tambahan: [], transport_aktif: false },
  ], null);

  await insertMany("products", [
    { brand_id: heylocal.id, sku: "HL-001", nama: "Gamis Polos", harga_min: 99000, harga_max: 199000, aktif: true },
    { brand_id: heylocal.id, sku: "HL-002", nama: "Hijab Segi Empat", harga_min: 39000, harga_max: 79000, aktif: true },
    { brand_id: heylocal.id, sku: "HL-003", nama: "Tunik Linen", harga_min: 129000, harga_max: 229000, aktif: true },
    { brand_id: boonaboo.id, sku: "BB-001", nama: "Breast Pump Elektrik", harga_min: 399000, harga_max: 899000, aktif: true },
    { brand_id: heymale.id, sku: "HM-001", nama: "Kemeja Oxford", harga_min: 149000, harga_max: 249000, aktif: true },
  ], null);

  await insertMany("signatories", [
    { jenis_dokumen: "form_pembayaran", brand_id: "", urutan: 1, peran_ttd: "diajukan", user_id: users["Koordinator Demo"], nama: "Koordinator Demo", jabatan: "Marketplace Specialist", aktif: true },
    { jenis_dokumen: "form_pembayaran", brand_id: "", urutan: 2, peran_ttd: "disetujui", user_id: users["Manager Demo"], nama: "Manager Demo", jabatan: "Online Commercial Manager", aktif: true },
    { jenis_dokumen: "form_pembayaran", brand_id: "", urutan: 3, peran_ttd: "diketahui", user_id: users["Finance Demo"], nama: "Finance Demo", jabatan: "Finance", aktif: true },
    { jenis_dokumen: "internal_memo", brand_id: "", urutan: 1, peran_ttd: "diajukan", user_id: users["Manager Demo"], nama: "Manager Demo", jabatan: "Project Manager", aktif: true },
    { jenis_dokumen: "internal_memo", brand_id: "", urutan: 2, peran_ttd: "disetujui", user_id: users["Finance Demo"], nama: "Finance Demo", jabatan: "Chief Finance Officer", aktif: true },
  ], null);

  console.log("Seed demo selesai. Login dengan email/WA akun demo, password: demo1234");
  console.log(people.map((p) => `  ${p.roles.join(",").padEnd(22)} ${p.email || p.wa}`).join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
