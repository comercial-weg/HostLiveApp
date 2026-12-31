import "server-only";
import { createHash } from "node:crypto";
import { Actor, all, insert } from "../db";
import { saveFile } from "../storage";
import { addDays, mondayOf, wibParts } from "../time";
import { loadLookups } from "./common";
import { FILE_INFO, JENIS_FILE_URUT, detectFile, periodeDariIsi, readAoa, type JenisFile, type JenisSesi } from "./marketplace-files";
import { applyImport, platformKind, previewImport, type ImportPreview } from "./seller-import";

/**
 * Spesifikasi U2–U9: unggah beberapa file mentah marketplace sekaligus. Jenis file dikenali dari
 * kolomnya; sesi hanya diambil dari Shopee Live List dan TikTok Live Analysis, tiga file lain
 * dicatat sebagai file laporan untuk daftar kelengkapan per brand per minggu (U8).
 */

export type HasilFile = {
  nama: string;
  status: "diterima" | "ditolak" | "dilewati";
  pesan?: string;
  jenis?: JenisFile;
  label?: string;
  sesi?: boolean;
  minggu?: string;
  periode?: { dari: string; sampai: string } | null;
  ringkas?: { baris: number; gmv: number; pesanan: number; penonton: number; perluCek: number };
  preview?: ImportPreview;
  hasil?: { diperbarui: number; dibuat: number; selisihBesar: number; valid: number; gagal: number };
};

export type BulkInput = { files: { name: string; type?: string; buf: Buffer }[]; brandId: string; minggu: string; terapkan: boolean; actor: Actor; bolehBrand?: (brandId: string) => boolean };

const MAKS_FILE = 10 * 1024 * 1024;

function ringkas(p: ImportPreview) {
  const rows = p.rows.filter((r) => r.mulai);
  const sum = (f: string) => rows.reduce((t, r) => t + (r.values[f] ?? 0), 0);
  return { baris: rows.length, gmv: sum("gmv"), pesanan: sum("pesanan"), penonton: sum("views"), perluCek: p.rows.filter((r) => r.perluCek).length };
}

export async function processBulk(input: BulkInput): Promise<{ files: HasilFile[]; brandId: string }> {
  const L = await loadLookups();
  const platformFor = (kind: "shopee" | "tiktok" | "campuran") => L.platforms.find((p) => p.aktif !== false && platformKind(L, p.id) === kind)?.id ?? "";
  const imports = await all("data_imports", { fresh: true });
  const hasil: HasilFile[] = input.files.map((f) => ({ nama: f.name, status: "diterima" }));
  const dibaca: { i: number; buf: Buffer; hash: string; aoa: unknown[][]; jenis: JenisFile; barisJudul: number }[] = [];
  const hashBatch = new Map<string, string>();

  input.files.forEach((f, i) => {
    const h = hasil[i];
    if (!/\.(xlsx|xls|csv)$/i.test(f.name)) return Object.assign(h, { status: "ditolak", pesan: "Format file harus .xlsx atau .csv (format asli dari Seller Center)." });
    if (f.buf.length > MAKS_FILE) return Object.assign(h, { status: "ditolak", pesan: "File terlalu besar (maks 10 MB)." });
    const hash = createHash("sha256").update(f.buf).digest("hex");
    // U9: isi sama persis dengan file lain di unggahan ini.
    const kembar = hashBatch.get(hash);
    if (kembar) return Object.assign(h, { status: "dilewati", pesan: `Isinya sama persis dengan ${kembar} di unggahan ini; dilewati.` });
    hashBatch.set(hash, f.name);
    let aoa: unknown[][];
    try {
      aoa = readAoa(f.buf, f.name);
    } catch {
      return Object.assign(h, { status: "ditolak", pesan: "File tidak bisa dibaca. Pastikan file asli hasil unduhan, belum diubah." });
    }
    const d = detectFile(aoa);
    if (!d.ok) return Object.assign(h, { status: "ditolak", pesan: d.pesan });
    Object.assign(h, { jenis: d.jenis, label: FILE_INFO[d.jenis].label, sesi: FILE_INFO[d.jenis].sesi });
    // U9: file yang sama sudah pernah diterima (dan untuk file sesi, barisnya sudah diterapkan).
    const lama = imports.find((x) => {
      if (x.deleted_at || x.hash_isi !== hash || x.status_file === "ditolak") return false;
      if (input.brandId && x.brand_id && x.brand_id !== input.brandId) return false;
      if (!FILE_INFO[d.jenis].sesi) return true;
      const ring = (x.catatan_error as { ringkasan?: Record<string, number> } | null)?.ringkasan ?? {};
      return (x.baris_berhasil ?? 0) > 0 && !(ring.terkunci > 0);
    });
    if (lama) return Object.assign(h, { status: "dilewati", pesan: `Isinya sama persis dengan file ${lama.nama_file || ""} yang sudah diunggah ${wibParts(lama.created_at).date}; dilewati.`.replace("file  yang", "file yang") });
    dibaca.push({ i, buf: f.buf, hash, aoa, jenis: d.jenis, barisJudul: d.barisJudul });
  });

  // File sesi dulu: brand unggahan ini bisa diambil dari kolom akun bila tidak dipilih.
  dibaca.sort((a, b) => Number(FILE_INFO[b.jenis].sesi) - Number(FILE_INFO[a.jenis].sesi));
  let brandId = input.brandId;
  for (const f of dibaca) {
    const h = hasil[f.i];
    const info = FILE_INFO[f.jenis];
    // Template Manual memuat dua platform: baris dipisah per kolom Platform.
    const parts: { platformId: string; aoa: unknown[][] }[] = [];
    if (info.platform === "campuran") {
      const head = f.aoa[f.barisJudul] ?? [];
      const cPlat = head.findIndex((c) => String(c).trim().toLowerCase() === "platform");
      for (const kind of ["shopee", "tiktok"] as const) {
        const rows = f.aoa.slice(f.barisJudul + 1).filter((r) => new RegExp(kind, "i").test(String(r[cPlat] ?? "")));
        if (rows.length && platformFor(kind)) parts.push({ platformId: platformFor(kind), aoa: [head, ...rows] });
      }
      if (!parts.length) {
        Object.assign(h, { status: "ditolak", pesan: "Template Manual belum berisi baris (selain baris contoh) dengan Platform Shopee atau TikTok." });
        continue;
      }
    } else {
      const platformId = platformFor(info.platform);
      if (!platformId) {
        Object.assign(h, { status: "ditolak", pesan: `Platform ${info.platform === "shopee" ? "Shopee" : "TikTok"} belum ada di Data Master.` });
        continue;
      }
      parts.push({ platformId, aoa: f.aoa });
    }
    const platformId = parts[0].platformId;
    if (info.sesi) {
      const previews: ImportPreview[] = [];
      for (const part of parts) {
        const pp = await previewImport(f.buf, input.files[f.i].name, part.platformId, input.brandId, { jenis: f.jenis as JenisSesi, barisJudul: part.aoa === f.aoa ? f.barisJudul : 0, aoa: part.aoa });
        // Baris brand di luar lingkup pengguna tidak diterapkan.
        if (input.bolehBrand) {
          for (const row of pp.rows) if (row.brand_id && !input.bolehBrand(row.brand_id) && !["tidak_cocok", "tidak_terbaca"].includes(row.status)) {
            pp.ringkasan[row.status]--; pp.ringkasan.tidak_cocok++;
            Object.assign(row, { status: "tidak_cocok", pesan: "Brand di luar lingkup Anda." });
          }
        }
        previews.push(pp);
      }
      const p: ImportPreview = previews.length === 1 ? previews[0] : {
        kind: previews[0].kind, jenis: previews[0].jenis, kolom: previews[0].kolom,
        rows: previews.flatMap((x) => x.rows),
        ringkasan: Object.fromEntries(Object.keys(previews[0].ringkasan).map((k) => [k, previews.reduce((t, x) => t + x.ringkasan[k as keyof typeof x.ringkasan], 0)])) as ImportPreview["ringkasan"],
      };
      const tgl = p.rows.filter((r) => r.mulai).map((r) => wibParts(r.mulai!).date).sort();
      const periode = tgl.length ? { dari: tgl[0], sampai: tgl[tgl.length - 1] } : null;
      const brands = [...new Set(p.rows.map((r) => r.brand_id).filter(Boolean))] as string[];
      if (!brandId && brands.length === 1) brandId = brands[0];
      Object.assign(h, { preview: p, periode, minggu: periode ? mondayOf(periode.dari) : input.minggu, ringkas: ringkas(p) });
      if (!p.rows.length) Object.assign(h, { status: "ditolak", pesan: "File tidak berisi baris sesi." });
      else if (input.terapkan) {
        const url = await saveFile(f.buf, `seller-center-${input.files[f.i].name}`, input.files[f.i].type || "application/octet-stream");
        const tot = { diperbarui: 0, dibuat: 0, selisihBesar: 0, valid: 0, gagal: 0 };
        for (let k = 0; k < previews.length; k++) {
          const r = await applyImport(previews[k], url, input.files[f.i].name, input.actor, {
            hash: f.hash, brand_id: input.brandId || (brands.length === 1 ? brands[0] : ""), platform_id: parts[k].platformId,
            jenis_file: f.jenis, minggu: h.minggu, periode_dari: periode?.dari, periode_sampai: periode?.sampai,
          });
          for (const key of Object.keys(tot) as (keyof typeof tot)[]) tot[key] += r[key];
        }
        h.hasil = tot;
        // File TikTok "Semua akun tertaut" bisa berisi beberapa brand: tandai kelengkapan untuk tiap brand.
        if (!input.brandId && brands.length > 1) {
          for (const b of brands) {
            await insert("data_imports", {
              jenis: `penanda_${f.jenis}`, file_url: url, jumlah_baris: p.rows.filter((r) => r.brand_id === b).length, baris_berhasil: 0, baris_gagal: 0, catatan_error: null,
              diimpor_oleh: input.actor?.id ?? "", hash_isi: "", brand_id: b, platform_id: platformId,
              jenis_file: f.jenis, minggu: h.minggu ?? "", periode_dari: periode?.dari ?? "", periode_sampai: periode?.sampai ?? "", status_file: "diterima", nama_file: input.files[f.i].name,
            }, input.actor);
          }
        }
      }
    } else {
      // Tanggal periode biasanya di baris keterangan di atas judul kolom.
      const periode = periodeDariIsi(f.aoa);
      const baris = f.aoa.slice(f.barisJudul + 1).filter((r) => r.some((v) => v !== "" && v !== null)).length;
      Object.assign(h, { periode, minggu: periode ? mondayOf(periode.dari) : input.minggu });
      if (!brandId) h.pesan = "Pilih brand supaya file laporan ini tercatat di daftar kelengkapan.";
      if (input.terapkan) {
        const url = await saveFile(f.buf, `laporan-${input.files[f.i].name}`, input.files[f.i].type || "application/octet-stream");
        await insert("data_imports", {
          jenis: `laporan_${f.jenis}`, file_url: url, jumlah_baris: baris, baris_berhasil: baris, baris_gagal: 0, catatan_error: null,
          diimpor_oleh: input.actor?.id ?? "", hash_isi: f.hash, brand_id: brandId, platform_id: platformId,
          jenis_file: f.jenis, minggu: h.minggu, periode_dari: periode?.dari ?? "", periode_sampai: periode?.sampai ?? "", status_file: "diterima", nama_file: input.files[f.i].name,
        }, input.actor);
      }
    }
  }
  // U8: file ditolak juga dicatat supaya tampil di daftar kelengkapan.
  if (input.terapkan) {
    for (const h of hasil.filter((x) => x.status === "ditolak")) {
      await insert("data_imports", {
        jenis: "ditolak", file_url: "", jumlah_baris: 0, baris_berhasil: 0, baris_gagal: 0, catatan_error: { pesan: h.pesan ?? "" },
        diimpor_oleh: input.actor?.id ?? "", hash_isi: "", brand_id: brandId, platform_id: "",
        jenis_file: h.jenis ?? "", minggu: h.minggu ?? input.minggu, periode_dari: "", periode_sampai: "", status_file: "ditolak", nama_file: h.nama,
      }, input.actor);
    }
  }
  return { files: hasil, brandId };
}

export type StatusFile = { jenis: JenisFile; label: string; wajib: boolean; status: "masuk" | "belum" | "ditolak"; nama?: string; waktu?: string; periodeBeda?: boolean; pesan?: string };

/** Spesifikasi U8: status 5 file per brand per minggu. Leaderboard cukup menunggu 2 file sesi. */
export async function fileStatusMinggu(brandId: string, minggu: string): Promise<{ files: StatusFile[]; sesiLengkap: boolean }> {
  const senin = mondayOf(minggu);
  const minggu7 = addDays(senin, 6);
  const rows = (await all("data_imports")).filter((x) => !x.deleted_at && x.brand_id === brandId && x.minggu === senin && x.jenis_file).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const files = JENIS_FILE_URUT.map((jenis): StatusFile => {
    const info = FILE_INFO[jenis];
    const masuk = rows.find((x) => x.jenis_file === jenis && x.status_file === "diterima");
    const tolak = rows.find((x) => x.jenis_file === jenis && x.status_file === "ditolak");
    const base = { jenis, label: info.label, wajib: info.sesi };
    if (masuk) {
      const periodeBeda = !!masuk.periode_dari && (masuk.periode_dari < senin || (masuk.periode_sampai || masuk.periode_dari) > minggu7);
      return { ...base, status: "masuk", nama: masuk.nama_file, waktu: masuk.created_at, periodeBeda };
    }
    if (tolak) return { ...base, status: "ditolak", nama: tolak.nama_file, waktu: tolak.created_at, pesan: (tolak.catatan_error as { pesan?: string } | null)?.pesan };
    return { ...base, status: "belum" };
  });
  return { files, sesiLengkap: files.filter((f) => f.wajib).every((f) => f.status === "masuk") };
}
