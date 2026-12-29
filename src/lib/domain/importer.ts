import "server-only";
import { encrypt } from "../crypto";
import * as XLSX from "xlsx";
import { all, insert, insertMany, updateWhere, Actor, NewRow, Row } from "../db";
import { randomUUID } from "crypto";
import { normalizeWa, hashPassword } from "../auth";
import { ROLE_CODES, RoleCode, SessionUser, can, hasRole } from "../rbac";
import { validEmail, validWa } from "./master";

/**
 * Impor Excel massal (akun + profil, produk). Semua baris divalidasi dulu;
 * baris yang salah ditolak tanpa membatalkan baris yang benar.
 */

export type ImportKind = "akun" | "produk";

type ColDef = { key: string; label: string; required?: boolean; contoh: string; ket: string };

export const COLUMNS: Record<ImportKind, ColDef[]> = {
  akun: [
    { key: "nama_lengkap", label: "nama_lengkap", required: true, contoh: "Fatimah Azzahra", ket: "Nama sesuai KTP" },
    { key: "nama_panggilan", label: "nama_panggilan", contoh: "Fatima", ket: "" },
    { key: "no_wa", label: "no_wa", required: true, contoh: "081234567890", ket: "Format 08xx atau 628xx; tidak boleh ganda" },
    { key: "email", label: "email", contoh: "fatima@contoh.com", ket: "Opsional; tidak boleh ganda" },
    { key: "password", label: "password", contoh: "rahasia123", ket: "Opsional, min. 8 karakter. Kosong = belum bisa login" },
    { key: "peran", label: "peran", required: true, contoh: "host_freelance", ket: `Kode peran dipisah koma: ${ROLE_CODES.join(", ")}` },
    { key: "brand", label: "brand", contoh: "Heylocal, Boonaboo", ket: "Nama brand dipisah koma (harus sudah ada di master)" },
    { key: "boleh_dijadwalkan", label: "boleh_dijadwalkan", contoh: "ya", ket: "ya/tidak; berlaku untuk semua brand di kolom brand" },
    { key: "status", label: "status", contoh: "aktif", ket: "onboarding, aktif, nonaktif, keluar (bawaan aktif)" },
    { key: "jenis", label: "jenis", contoh: "host", ket: "host/op (kosong = dari peran)" },
    { key: "status_kerja", label: "status_kerja", contoh: "freelance", ket: "freelance/inhouse (kosong = dari peran)" },
    { key: "jenis_kelamin", label: "jenis_kelamin", contoh: "P", ket: "L/P" },
    { key: "tanggal_lahir", label: "tanggal_lahir", contoh: "2000-05-17", ket: "YYYY-MM-DD" },
    { key: "domisili", label: "domisili", contoh: "Jakarta Selatan", ket: "" },
    { key: "bank", label: "bank", contoh: "BCA", ket: "" },
    { key: "no_rekening", label: "no_rekening", contoh: "1234567890", ket: "Tulis sebagai teks supaya nol di depan tidak hilang" },
    { key: "nama_rekening", label: "nama_rekening", contoh: "Fatimah Azzahra", ket: "" },
    { key: "npwp", label: "npwp", contoh: "", ket: "Opsional" },
    { key: "kontak_darurat", label: "kontak_darurat", contoh: "Ibu - 08111111111", ket: "Nama, hubungan, nomor" },
    // Revisi #18: foto proper & masa kontrak (#14), tier fee host freelance (#19).
    { key: "foto_profil", label: "foto_profil", contoh: "", ket: "Opsional; tautan gambar yang bisa dibuka. Foto juga bisa diunggah di halaman akun" },
    { key: "kontrak_jenis", label: "kontrak_jenis", contoh: "freelance", ket: "freelance/pkwt; diisi bila ada kontrak" },
    { key: "kontrak_mulai", label: "kontrak_mulai", contoh: "2026-12-01", ket: "YYYY-MM-DD; wajib bila kontrak_jenis diisi" },
    { key: "kontrak_selesai", label: "kontrak_selesai", contoh: "2027-05-31", ket: "YYYY-MM-DD; kosong = tanpa tanggal akhir" },
    { key: "tier_fee", label: "tier_fee", contoh: "1", ket: "1/2/3; hanya untuk host freelance" },
    { key: "tier_berlaku", label: "tier_berlaku", contoh: "2026-12-01", ket: "YYYY-MM-DD; kosong = kontrak_mulai, atau hari ini" },
  ],
  produk: [
    { key: "brand", label: "brand", required: true, contoh: "Heylocal", ket: "Nama brand (harus sudah ada di master)" },
    { key: "sku", label: "sku", required: true, contoh: "HL-GMS-001", ket: "SKU yang sudah ada di brand yang sama akan diperbarui" },
    { key: "nama", label: "nama", required: true, contoh: "Gamis Aira Navy", ket: "" },
    { key: "harga_min", label: "harga_min", required: true, contoh: "189000", ket: "Angka tanpa titik" },
    { key: "harga_max", label: "harga_max", required: true, contoh: "229000", ket: "Angka tanpa titik, ≥ harga_min" },
  ],
};

export function templateWorkbook(kind: ImportKind): Buffer {
  const cols = COLUMNS[kind];
  const wb = XLSX.utils.book_new();
  const data = XLSX.utils.aoa_to_sheet([cols.map((c) => c.label), cols.map((c) => c.contoh)]);
  data["!cols"] = cols.map((c) => ({ wch: Math.max(14, c.label.length + 2) }));
  // Kolom teks supaya nomor WA/rekening tidak berubah jadi angka.
  for (let r = 1; r < 500; r++) {
    cols.forEach((c, i) => {
      if (["no_wa", "no_rekening", "npwp", "sku"].includes(c.key)) {
        const ref = XLSX.utils.encode_cell({ r, c: i });
        data[ref] = data[ref] ?? { t: "s", v: "" };
        data[ref].z = "@";
      }
    });
  }
  data["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 499, c: cols.length - 1 } });
  XLSX.utils.book_append_sheet(wb, data, "data");
  const help = XLSX.utils.aoa_to_sheet([
    ["Kolom", "Wajib", "Keterangan"],
    ...cols.map((c) => [c.label, c.required ? "ya" : "", c.ket]),
    [],
    ["Hapus baris contoh sebelum diimpor. Baris pertama sheet 'data' adalah header dan tidak boleh diubah."],
  ]);
  help["!cols"] = [{ wch: 20 }, { wch: 8 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, help, "petunjuk");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

function cellStr(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    const d = new Date(v.getTime() - v.getTimezoneOffset() * 60_000);
    return d.toISOString().slice(0, 10);
  }
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  return String(v).trim();
}

/** Membaca sheet pertama; mengembalikan baris sebagai objek kolom → teks. */
export function parseWorkbook(buf: Buffer): { rows: Record<string, string>[]; header: string[] } {
  const wb = XLSX.read(buf, { type: "buffer", cellDates: true });
  const ws = wb.Sheets["data"] ?? wb.Sheets[wb.SheetNames[0]];
  if (!ws) return { rows: [], header: [] };
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
  const header = (aoa[0] ?? []).map((h) => cellStr(h).toLowerCase());
  const rows = aoa
    .slice(1)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, cellStr(r[i])])))
    .filter((r) => Object.values(r).some((v) => v !== ""));
  return { rows, header };
}

export type RowError = { baris: number; pesan: string[]; data: Record<string, string> };
export type ImportResult = { total: number; berhasil: number; gagal: number; errors: RowError[]; dryRun: boolean; diperbarui?: number };

const yes = (v: string) => /^(ya|y|yes|true|1)$/i.test(v.trim());
const split = (v: string) => v.split(/[,;]/).map((s) => s.trim()).filter(Boolean);

function newUserId() {
  return `u_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export async function runImport(u: SessionUser, kind: ImportKind, buf: Buffer, fileName: string, dryRun: boolean, actor: Actor): Promise<ImportResult> {
  if (kind === "akun" && !can(u, "master", "K")) throw new Error("Hanya Super Admin yang bisa mengimpor akun.");
  if (kind === "produk" && !can(u, "master", "K") && !hasRole(u, "brand_approval")) throw new Error("Anda tidak punya akses impor produk.");
  const { rows, header } = parseWorkbook(buf);
  const missingCols = COLUMNS[kind].filter((c) => c.required && !header.includes(c.key)).map((c) => c.key);
  if (missingCols.length) throw new Error(`Kolom wajib tidak ditemukan di header: ${missingCols.join(", ")}. Gunakan template terbaru.`);
  if (!rows.length) throw new Error("File tidak berisi baris data.");

  const brands = await all("brands", { fresh: true });
  const brandByName = new Map(brands.map((b) => [b.nama.trim().toLowerCase(), b]));
  const errors: RowError[] = [];
  let berhasil = 0;
  let diperbarui = 0;

  if (kind === "akun") {
    const users = await all("users", { fresh: true });
    const dbWa = new Set(users.map((x) => normalizeWa(x.no_wa)));
    const dbEmail = new Set(users.filter((x) => x.email).map((x) => x.email.toLowerCase()));
    const fileWa = new Map<string, number>();
    const fileEmail = new Map<string, number>();
    rows.forEach((r) => {
      const wa = normalizeWa(r.no_wa);
      if (wa) fileWa.set(wa, (fileWa.get(wa) ?? 0) + 1);
      const em = (r.email ?? "").toLowerCase();
      if (em) fileEmail.set(em, (fileEmail.get(em) ?? 0) + 1);
    });
    type Valid = { r: Record<string, string>; wa: string; email: string; roles: RoleCode[]; brandIds: string[] };
    const valid: Valid[] = [];
    rows.forEach((r, i) => {
      const pesan: string[] = [];
      for (const c of COLUMNS.akun) if (c.required && !r[c.key]) pesan.push(`${c.key} wajib diisi`);
      const wa = normalizeWa(r.no_wa);
      if (r.no_wa && !validWa(wa)) pesan.push(`no_wa "${r.no_wa}" format salah`);
      if (wa && dbWa.has(wa)) pesan.push(`no_wa ${wa} sudah terdaftar`);
      if (wa && (fileWa.get(wa) ?? 0) > 1) pesan.push(`no_wa ${wa} ganda di file`);
      const email = (r.email ?? "").toLowerCase();
      if (!validEmail(email)) pesan.push(`email "${r.email}" format salah`);
      if (email && dbEmail.has(email)) pesan.push(`email ${email} sudah terdaftar`);
      if (email && (fileEmail.get(email) ?? 0) > 1) pesan.push(`email ${email} ganda di file`);
      if (r.password && r.password.length < 8) pesan.push("password minimal 8 karakter");
      const roles = split(r.peran ?? "") as RoleCode[];
      const badRoles = roles.filter((x) => !ROLE_CODES.includes(x));
      if (badRoles.length) pesan.push(`peran tidak dikenal: ${badRoles.join(", ")}`);
      const brandNames = split(r.brand ?? "");
      const brandIds: string[] = [];
      for (const n of brandNames) {
        const b = brandByName.get(n.toLowerCase());
        if (!b) pesan.push(`brand "${n}" tidak ada di master`);
        else brandIds.push(b.id);
      }
      if (r.status && !["onboarding", "aktif", "nonaktif", "keluar"].includes(r.status)) pesan.push(`status "${r.status}" tidak valid`);
      if (r.jenis && !["host", "op"].includes(r.jenis.toLowerCase())) pesan.push(`jenis "${r.jenis}" harus host/op`);
      if (r.status_kerja && !["freelance", "inhouse"].includes(r.status_kerja.toLowerCase())) pesan.push(`status_kerja "${r.status_kerja}" harus freelance/inhouse`);
      if (r.jenis_kelamin && !["L", "P"].includes(r.jenis_kelamin.toUpperCase())) pesan.push("jenis_kelamin harus L/P");
      if (r.tanggal_lahir && !/^\d{4}-\d{2}-\d{2}$/.test(r.tanggal_lahir)) pesan.push("tanggal_lahir harus YYYY-MM-DD");
      const ymd = (k: string) => r[k] && !/^\d{4}-\d{2}-\d{2}$/.test(r[k]) && pesan.push(`${k} harus YYYY-MM-DD`);
      ymd("kontrak_mulai");
      ymd("kontrak_selesai");
      ymd("tier_berlaku");
      if (r.kontrak_jenis && !["freelance", "pkwt"].includes(r.kontrak_jenis.toLowerCase())) pesan.push("kontrak_jenis harus freelance/pkwt");
      if (r.kontrak_jenis && !r.kontrak_mulai) pesan.push("kontrak_mulai wajib bila kontrak_jenis diisi");
      if (r.kontrak_mulai && r.kontrak_selesai && r.kontrak_selesai < r.kontrak_mulai) pesan.push("kontrak_selesai harus setelah kontrak_mulai");
      if (r.foto_profil && !/^(https?:\/\/|\/api\/files\/)/.test(r.foto_profil)) pesan.push("foto_profil harus berupa tautan (http/https)");
      if (r.tier_fee) {
        const isHostFl = (r.jenis ? r.jenis.toLowerCase() === "host" : roles.includes("host_freelance")) &&
          (r.status_kerja ? r.status_kerja.toLowerCase() === "freelance" : roles.includes("host_freelance"));
        if (!["1", "2", "3"].includes(r.tier_fee)) pesan.push("tier_fee harus 1, 2, atau 3");
        else if (!isHostFl) pesan.push("tier_fee hanya untuk host freelance");
      }
      // Password dan data rekening tidak ditampilkan ulang di tabel galat.
      const tampil = { ...r, ...(r.password ? { password: "••••" } : {}), ...(r.no_rekening ? { no_rekening: "••••" } : {}), ...(r.npwp ? { npwp: "••••" } : {}) };
      if (pesan.length) errors.push({ baris: i + 2, pesan, data: tampil });
      else valid.push({ r, wa, email, roles, brandIds });
    });

    if (!dryRun) {
      // Semua akun ditulis per tabel sekaligus (bukan per orang), supaya impor
      // puluhan akun tidak menghabiskan kuota tulis Google Sheets.
      const roles = await all("roles", { fresh: true });
      const userRows: NewRow<"users">[] = [];
      const roleRows: NewRow<"user_roles">[] = [];
      const accessRows: NewRow<"user_brand_access">[] = [];
      const profileRows: NewRow<"worker_profiles">[] = [];
      const contractRows: NewRow<"contracts">[] = [];
      const tierRows: NewRow<"worker_tiers">[] = [];
      const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
      for (const v of valid) {
        const r = v.r;
        const id = newUserId();
        userRows.push({
          id,
          nama_lengkap: r.nama_lengkap,
          nama_panggilan: r.nama_panggilan || r.nama_lengkap.split(" ")[0],
          no_wa: v.wa,
          email: v.email,
          password_hash: r.password ? await hashPassword(r.password) : "",
          status: r.status || "aktif",
        });
        for (const code of new Set(v.roles)) {
          const role = roles.find((x) => x.kode === code);
          if (role) roleRows.push({ user_id: id, role_id: role.id });
        }
        const boleh = r.boleh_dijadwalkan ? yes(r.boleh_dijadwalkan) : true;
        for (const b of new Set(v.brandIds)) accessRows.push({ user_id: id, brand_id: b, boleh_dijadwalkan: boleh });
        const isWorker = v.roles.some((x) => /^(host|op)_/.test(x));
        if (isWorker || r.jenis) {
          profileRows.push({
            user_id: id,
            jenis: (r.jenis || (v.roles.some((x) => x.startsWith("op_")) && !v.roles.some((x) => x.startsWith("host_")) ? "op" : "host")).toLowerCase(),
            status_kerja: (r.status_kerja || (v.roles.some((x) => x.endsWith("_inhouse")) ? "inhouse" : "freelance")).toLowerCase(),
            jenis_kelamin: (r.jenis_kelamin ?? "").toUpperCase(),
            tanggal_lahir: r.tanggal_lahir ?? "",
            domisili: r.domisili ?? "",
            bank: r.bank ?? "",
            no_rekening: encrypt(r.no_rekening ?? ""),
            nama_rekening: r.nama_rekening ?? "",
            npwp: encrypt(r.npwp ?? ""),
            kontak_darurat: r.kontak_darurat ?? "",
            foto_profil: r.foto_profil ?? "",
          });
        }
        if (r.kontrak_mulai) {
          contractRows.push({
            user_id: id, jenis: (r.kontrak_jenis || "freelance").toLowerCase(), brand_ids: [...new Set(v.brandIds)],
            tarif_awal: null, mulai: r.kontrak_mulai, selesai: r.kontrak_selesai ?? "", file_pdf: "", ditandatangani_at: "", status: "aktif",
          });
        }
        if (r.tier_fee) tierRows.push({ user_id: id, tier: r.tier_fee, berlaku_mulai: r.tier_berlaku || r.kontrak_mulai || today, catatan: "impor akun" });
      }
      await insertMany("users", userRows, actor);
      await insertMany("user_roles", roleRows, actor);
      await insertMany("user_brand_access", accessRows, actor);
      await insertMany("worker_profiles", profileRows, actor);
      await insertMany("contracts", contractRows, actor);
      await insertMany("worker_tiers", tierRows, actor);
      berhasil = userRows.length;
    } else berhasil = valid.length;
  } else {
    const products = await all("products", { fresh: true });
    const seen = new Map<string, number>();
    rows.forEach((r) => {
      const k = `${(r.brand ?? "").toLowerCase()}|${(r.sku ?? "").toLowerCase()}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    });
    type Valid = { brandId: string; sku: string; nama: string; min: number; max: number; existing?: Row<"products"> };
    const valid: Valid[] = [];
    rows.forEach((r, i) => {
      const pesan: string[] = [];
      for (const c of COLUMNS.produk) if (c.required && !r[c.key]) pesan.push(`${c.key} wajib diisi`);
      const b = brandByName.get((r.brand ?? "").toLowerCase());
      if (r.brand && !b) pesan.push(`brand "${r.brand}" tidak ada di master`);
      if (b && u.brandIds !== "all" && !u.brandIds.includes(b.id)) pesan.push(`Anda tidak punya akses brand ${b.nama}`);
      const min = Number(String(r.harga_min).replace(/[.\s]/g, "").replace(",", "."));
      const max = Number(String(r.harga_max).replace(/[.\s]/g, "").replace(",", "."));
      if (r.harga_min && (!Number.isFinite(min) || min < 0)) pesan.push(`harga_min "${r.harga_min}" bukan angka`);
      if (r.harga_max && (!Number.isFinite(max) || max < 0)) pesan.push(`harga_max "${r.harga_max}" bukan angka`);
      if (Number.isFinite(min) && Number.isFinite(max) && max < min) pesan.push("harga_max lebih kecil dari harga_min");
      const k = `${(r.brand ?? "").toLowerCase()}|${(r.sku ?? "").toLowerCase()}`;
      if ((seen.get(k) ?? 0) > 1) pesan.push(`SKU ${r.sku} ganda di file`);
      if (pesan.length) errors.push({ baris: i + 2, pesan, data: r });
      else {
        const existing = products.find((p) => p.brand_id === b!.id && p.sku.toLowerCase() === r.sku.toLowerCase());
        valid.push({ brandId: b!.id, sku: r.sku, nama: r.nama, min, max, existing });
      }
    });
    if (!dryRun) {
      const ubah = new Map(valid.filter((v) => v.existing).map((v) => [v.existing!.id, v]));
      if (ubah.size) {
        await updateWhere(
          "products",
          [...ubah.keys()],
          (cur) => {
            const v = ubah.get(cur.id);
            return v ? { nama: v.nama, harga_min: v.min, harga_max: v.max, aktif: true } : null;
          },
          actor,
        );
      }
      await insertMany(
        "products",
        valid.filter((v) => !v.existing).map((v) => ({ brand_id: v.brandId, sku: v.sku, nama: v.nama, harga_min: v.min, harga_max: v.max, aktif: true })),
        actor,
      );
      diperbarui = ubah.size;
      berhasil = valid.length;
    } else {
      berhasil = valid.length;
      diperbarui = valid.filter((v) => v.existing).length;
    }
  }

  if (!dryRun) {
    await insert(
      "data_imports",
      {
        jenis: kind,
        file_url: fileName,
        jumlah_baris: rows.length,
        baris_berhasil: berhasil,
        baris_gagal: errors.length,
        catatan_error: errors.map((e) => ({ baris: e.baris, pesan: e.pesan })),
        diimpor_oleh: u.id,
      },
      actor,
    );
  }
  return { total: rows.length, berhasil, gagal: errors.length, errors, dryRun, diperbarui };
}
