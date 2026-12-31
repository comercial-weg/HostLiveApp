import "server-only";
import { assertNotLocked } from "./data-status";
import { all, find, insert, insertMany, nowIso, Row, RuleError, serialize, update, updateWhere, where, Actor } from "../db";
import { SessionUser, hasRole, isOpOnly } from "../rbac";
import { getSettings } from "../settings";
import { notify, usersWithRole } from "../notify";
import { saveFile } from "../storage";
import { loadLookups, Lookups, sessionLabel } from "./common";
import { wibParts } from "../time";

/**
 * M5 Tracker live dan verifikasi.
 * Status laporan: belum_diisi → draf → diajukan → diverifikasi | dikembalikan → diajukan.
 * Laporan terverifikasi terkunci; koreksi lewat M9 (jenis koreksi_tracker).
 */

// ── Checklist kesiapan ────────────────────────────────────────────────────

export const CHECKLIST_GROUPS: { group: string; items: { key: string; label: string; ringkas?: boolean }[] }[] = [
  {
    group: "Kesiapan host",
    items: [
      { key: "host_hadir", label: "Host sudah datang dan absen" },
      { key: "dress_code", label: "Dress code dan penampilan sesuai brand", ringkas: true },
      { key: "produk_fokus", label: "Sudah membaca produk fokus dan promo sesi", ringkas: true },
    ],
  },
  {
    group: "Kesiapan alat",
    items: [
      { key: "hp_baterai", label: "HP dan baterai siap", ringkas: true },
      { key: "ring_light", label: "Ring light menyala", ringkas: true },
      { key: "mikrofon", label: "Mikrofon berfungsi" },
      { key: "internet", label: "Koneksi internet stabil", ringkas: true },
      { key: "akun_login", label: "Akun live sudah login", ringkas: true },
    ],
  },
  {
    group: "Kesiapan toko",
    items: [
      { key: "produk_dipin", label: "Produk sudah dipin", ringkas: true },
      { key: "harga_voucher", label: "Harga dan voucher benar", ringkas: true },
      { key: "sampel", label: "Sampel produk tersedia" },
      { key: "satu_platform", label: "Satu siaran satu platform (tanpa mirroring)", ringkas: true },
    ],
  },
];

export const HANDOVER_ITEMS = [
  { key: "serah_alat", label: "Alat diserahkan ke sesi berikutnya dalam kondisi baik" },
  { key: "serah_studio", label: "Studio rapi dan siap dipakai" },
];

/**
 * Spesifikasi C1: daftar kesiapan sebelum live (pra_live) dihapus karena sudah rutin. Catatan
 * "pra_live" tetap dipakai untuk melaporkan kendala sesi, tanpa butir centang. Data lama disimpan
 * dan masih ditampilkan di detail tracker (CHECKLIST_GROUPS).
 */
export function checklistItems(jenis: "pra_live" | "serah_terima", ringkas: boolean) {
  void ringkas;
  if (jenis === "serah_terima") return HANDOVER_ITEMS;
  return [];
}

export function activeAssignments(assignments: Row<"session_assignments">[], sessionId: string) {
  return assignments.filter((a) => a.session_id === sessionId && !["batal", "diganti"].includes(a.status));
}

export function isTrackerVerifier(u: SessionUser) {
  return hasRole(u, "super_admin", "koordinator");
}

/** Hak isi: orang yang bertugas di sesi itu, atau Koordinator/Super Admin. */
export async function sessionAccess(u: SessionUser, sessionId: string) {
  const session = await find("live_sessions", sessionId);
  if (!session) throw new RuleError("Sesi tidak ditemukan.");
  const assignments = activeAssignments(await all("session_assignments"), sessionId);
  const mine = assignments.find((a) => a.user_id === u.id);
  const verifier = isTrackerVerifier(u);
  const viewer = verifier || hasRole(u, "manager") || (hasRole(u, "brand_approval") && (u.brandIds === "all" || u.brandIds.includes(session.brand_id)));
  if (!mine && !viewer) throw new RuleError("Anda tidak bertugas di sesi ini.");
  return { session, assignments, mine, verifier, canFill: Boolean(mine) || verifier };
}

export async function saveChecklist(
  u: SessionUser,
  actor: Actor,
  input: { sessionId: string; jenis: "pra_live" | "serah_terima"; checked: string[]; kendala: string },
) {
  const { session, assignments, canFill } = await sessionAccess(u, input.sessionId);
  if (!canFill) throw new RuleError("Hanya yang bertugas di sesi ini yang bisa mengisi checklist.");
  if (input.jenis === "pra_live" && !input.kendala.trim()) throw new RuleError("Tulis kendalanya dulu.");
  const ringkas = !(session.butuh_op && session.butuh_op > 0);
  const items = checklistItems(input.jenis, ringkas);
  const item = Object.fromEntries(items.map((i) => [i.key, input.checked.includes(i.key)]));
  const unchecked = items.filter((i) => !item[i.key]).map((i) => i.label);
  const kendalaParts = [input.kendala.trim(), unchecked.length ? `Belum siap: ${unchecked.join(", ")}` : ""].filter(Boolean);
  const kendala = kendalaParts.join(". ");
  const status = kendala ? "ada_kendala" : "lengkap";
  const result = await serialize(`checklist:${input.sessionId}:${input.jenis}`, async () => {
    const existing = (await where("prelive_checklists", (c) => c.session_id === input.sessionId && c.jenis === input.jenis, { fresh: true }))[0];
    const data = { item, kendala, status, diisi_oleh: u.id, selesai_at: nowIso() };
    return existing
      ? update("prelive_checklists", existing.id, data, actor)
      : insert("prelive_checklists", { session_id: input.sessionId, jenis: input.jenis, ...data }, actor);
  });
  if (status === "ada_kendala") {
    const L = await loadLookups();
    await notify(await usersWithRole("koordinator"), "kendala_checklist", { sesi: sessionLabel(session, L), kendala }, { link: `/tracker/${input.sessionId}` });
  }
  void assignments;
  return result;
}

// ── Field laporan ─────────────────────────────────────────────────────────

export type ReportField = {
  key: keyof Row<"live_reports"> & string;
  label: string;
  required?: boolean | "shopee" | "iklan";
  group: string;
  optional?: boolean;
};

/** Bukti per laporan: ringkasan + daftar produk + scroll lanjutan (Dokumen Revisi poin 11.3). */
export const MAX_BUKTI_LAPORAN = 5;
/** Saat screenshot wajib, minimal 2 foto: ringkasan dan daftar produk. */
export const MIN_BUKTI_WAJIB = 2;

export const REPORT_FIELDS: ReportField[] = [
  { key: "views", label: "Total penonton (views)", required: true, group: "Trafik" },
  { key: "penonton_unik", label: "Penonton unik", required: true, group: "Trafik" },
  { key: "peak_viewers", label: "Penonton bersamaan tertinggi (peak)", required: true, group: "Trafik" },
  { key: "likes", label: "Like", required: true, group: "Engagement" },
  { key: "klik_produk", label: "Klik produk", required: true, group: "Produk" },
  { key: "add_to_cart", label: "Add to cart", required: "shopee", group: "Penjualan" },
  { key: "pesanan", label: "Pesanan", required: true, group: "Penjualan" },
  { key: "pembeli", label: "Pembeli", required: true, group: "Penjualan" },
  { key: "item_terjual", label: "Item terjual", required: true, group: "Penjualan" },
  { key: "gmv", label: "GMV (Rp)", required: true, group: "Penjualan" },
  { key: "biaya_iklan", label: "Biaya iklan live (Rp)", required: "iklan", group: "Iklan" },
  { key: "menit_gangguan", label: "Menit gangguan / siaran terputus", required: true, group: "Kualitas" },
  { key: "jumlah_peringatan", label: "Peringatan / pelanggaran dari platform", required: true, group: "Kepatuhan" },
  // opsional
  { key: "avg_concurrent", label: "Rata-rata penonton bersamaan", group: "Trafik", optional: true },
  { key: "avg_watch_detik", label: "Rata-rata durasi tonton (detik)", group: "Trafik", optional: true },
  { key: "penonton_1menit", label: "Penonton > 1 menit", group: "Trafik", optional: true },
  { key: "tayangan_feed", label: "Tayangan live di feed", group: "Trafik", optional: true },
  { key: "komentar", label: "Komentar", group: "Engagement", optional: true },
  { key: "share", label: "Share", group: "Engagement", optional: true },
  { key: "follower_baru", label: "Follower baru", group: "Engagement", optional: true },
  { key: "impresi_produk", label: "Impresi produk", group: "Produk", optional: true },
  { key: "produk_dipin", label: "Jumlah produk dipin", group: "Produk", optional: true },
  { key: "produk_dijelaskan", label: "Jumlah produk dijelaskan", group: "Produk", optional: true },
  { key: "voucher_diklaim", label: "Voucher diklaim", group: "Promo", optional: true },
  { key: "voucher_dipakai", label: "Voucher dipakai", group: "Promo", optional: true },
  { key: "jumlah_flash_sale", label: "Jumlah flash sale", group: "Promo", optional: true },
];

export const TRAFFIC_SOURCES = [
  { key: "organik", label: "FYP / organik (%)" },
  { key: "follower", label: "Follower (%)" },
  { key: "iklan", label: "Iklan (%)" },
  { key: "lainnya", label: "Lainnya (%)" },
];

export function isShopee(L: Lookups, platformId: string) {
  const p = L.platform.get(platformId);
  return /shopee/i.test(`${p?.kode ?? ""} ${p?.nama ?? ""}`);
}

export type ReportInput = {
  mulai_aktual: string;
  selesai_aktual: string;
  values: Partial<Record<string, number | null>>;
  ada_iklan: boolean;
  sumber_trafik: Record<string, number | null>;
  catatan: string;
  products: { product_id: string; qty: number | null; gmv: number | null }[];
  files: File[];
  /** Revisi #7: { field: nilai } isian yang berasal dari baca foto dashboard (audit). */
  ocr_fields?: Record<string, string | number>;
};

type N = number | null | undefined;
const nz = (v: N) => (v === null || v === undefined ? 0 : v);

/** Aturan logika saat input. Mengembalikan daftar pesan galat. */
export function validateLogic(v: Partial<Record<string, N>>, products: Row<"products">[]): string[] {
  const e: string[] = [];
  const has = (k: string) => v[k] !== null && v[k] !== undefined;
  if (has("pembeli") && has("pesanan") && nz(v.pembeli) > nz(v.pesanan)) e.push("Pembeli tidak boleh lebih dari pesanan.");
  if (has("item_terjual") && has("pesanan") && nz(v.item_terjual) < nz(v.pesanan)) e.push("Item terjual tidak boleh kurang dari pesanan.");
  if (has("klik_produk") && has("impresi_produk") && nz(v.impresi_produk) > 0 && nz(v.klik_produk) > nz(v.impresi_produk)) e.push("Klik produk tidak boleh lebih dari impresi produk.");
  if (has("add_to_cart") && has("pesanan") && nz(v.add_to_cart) > 0 && nz(v.add_to_cart) < nz(v.pesanan)) e.push("Add to cart tidak boleh kurang dari pesanan.");
  if (has("peak_viewers") && has("views") && nz(v.peak_viewers) > nz(v.views)) e.push("Peak penonton tidak boleh lebih dari total penonton.");
  if (has("penonton_unik") && has("views") && nz(v.penonton_unik) > nz(v.views)) e.push("Penonton unik tidak boleh lebih dari total penonton.");
  if (nz(v.pesanan) > 0 && has("gmv") && nz(v.gmv) === 0) e.push("Pesanan lebih dari 0 tetapi GMV 0 ditolak.");
  const priced = products.filter((p) => p.aktif !== false && (p.harga_min ?? 0) > 0);
  if (priced.length && has("gmv") && has("item_terjual") && nz(v.item_terjual) > 0) {
    const min = Math.min(...priced.map((p) => p.harga_min ?? 0));
    const max = Math.max(...priced.map((p) => p.harga_max || p.harga_min || 0));
    const lo = min * nz(v.item_terjual);
    const hi = max * nz(v.item_terjual);
    if (nz(v.gmv) < lo || nz(v.gmv) > hi) {
      e.push(`GMV harus di antara Rp${Math.round(lo).toLocaleString("id-ID")} (termurah × item) dan Rp${Math.round(hi).toLocaleString("id-ID")} (termahal × item).`);
    }
  }
  for (const [k, val] of Object.entries(v)) if (typeof val === "number" && val < 0) e.push(`Nilai ${k} tidak boleh negatif.`);
  return e;
}

function startHour(s: Pick<Row<"live_sessions">, "mulai_at">) {
  return wibParts(s.mulai_at).hour;
}

export function slotKey(s: Pick<Row<"live_sessions">, "brand_id" | "platform_id" | "mulai_at">) {
  return `${s.brand_id}|${s.platform_id}|${startHour(s)}`;
}

/** Deteksi anomali vs rata-rata 4 minggu laporan terverifikasi di slot yang sama. */
export async function detectAnomaly(session: Row<"live_sessions">, v: Partial<Record<string, N>>) {
  const s = await getSettings();
  const atas = Number(s.anomali_kali_atas);
  const bawah = Number(s.anomali_kali_bawah);
  const [reports, sessions] = await Promise.all([all("live_reports"), all("live_sessions")]);
  const sesMap = new Map(sessions.map((x) => [x.id, x]));
  const from = new Date(new Date(session.mulai_at).getTime() - 28 * 86_400_000).toISOString();
  const key = slotKey(session);
  const peers = reports.filter((r) => {
    if (r.status !== "diverifikasi" || r.session_id === session.id) return false;
    const ps = sesMap.get(r.session_id);
    return ps && ps.mulai_at >= from && ps.mulai_at < session.mulai_at && slotKey(ps) === key;
  });
  if (peers.length < 2) return [] as { metrik: string; nilai: number; rata: number; rasio: number }[];
  const out: { metrik: string; nilai: number; rata: number; rasio: number }[] = [];
  for (const m of ["gmv", "views", "pesanan"] as const) {
    const avg = peers.reduce((a, r) => a + nz(r[m]), 0) / peers.length;
    const val = nz(v[m]);
    if (avg <= 0) continue;
    const ratio = val / avg;
    if (ratio > atas || ratio < bawah) out.push({ metrik: m, nilai: val, rata: Math.round(avg), rasio: Math.round(ratio * 100) / 100 });
  }
  return out;
}

export type Anomali = { temuan?: { metrik: string; nilai: number; rata: number; rasio: number }[]; diminta_screenshot?: boolean; diminta_oleh?: string };

export function anomaliOf(r: Pick<Row<"live_reports">, "anomali"> | undefined): Anomali {
  const a = r?.anomali;
  return a && typeof a === "object" ? (a as Anomali) : {};
}

export async function screenshotRequired(session: Row<"live_sessions">, report?: Row<"live_reports">, temuan: unknown[] = []) {
  const s = await getSettings();
  let wajib: string[] = [];
  try {
    wajib = JSON.parse(s.screenshot_wajib_brand || "[]");
  } catch {
    wajib = [];
  }
  const a = anomaliOf(report);
  return wajib.includes(session.brand_id) || temuan.length > 0 || Boolean(a.diminta_screenshot);
}

export async function reportForSession(sessionId: string, fresh = false) {
  return (await where("live_reports", (r) => r.session_id === sessionId, { fresh }))[0];
}

/**
 * Simpan (draf) atau ajukan laporan sesi. Satu laporan per sesi (aturan 4),
 * terkunci setelah diverifikasi (aturan 7).
 */
export async function saveReport(u: SessionUser, actor: Actor, sessionId: string, input: ReportInput, submit: boolean) {
  const { session, assignments, canFill, verifier } = await sessionAccess(u, sessionId);
  if (!canFill) throw new RuleError("Hanya yang bertugas di sesi ini yang bisa mengisi laporan.");
  if (["batal", "kosong"].includes(session.status)) throw new RuleError("Sesi ini batal/kosong; tidak perlu laporan.");
  const L = await loadLookups();
  const settings = await getSettings();
  const products = await where("products", (p) => p.brand_id === session.brand_id);

  const v = { ...input.values };
  if (v.menit_gangguan === null || v.menit_gangguan === undefined) v.menit_gangguan = 0;
  if (v.jumlah_peringatan === null || v.jumlah_peringatan === undefined) v.jumlah_peringatan = 0;
  if (!input.ada_iklan) v.biaya_iklan = v.biaya_iklan ?? 0;

  const errors: string[] = [];
  const now = Date.now();
  const end = new Date(session.selesai_at).getTime();
  const lateMin = Number(settings.tracker_batas_menit);
  const lateHours = Number(settings.tracker_batas_jam_koordinator);
  const terlambat = now > end + lateMin * 60_000;
  let temuan: { metrik: string; nilai: number; rata: number; rasio: number }[] = [];

  if (submit) {
    if (now < new Date(session.mulai_at).getTime()) errors.push("Laporan baru bisa diajukan setelah sesi dimulai.");
    if (now > end + lateHours * 3_600_000 && !verifier) {
      errors.push(`Sudah lewat ${lateHours} jam setelah sesi; laporan hanya bisa diajukan dengan persetujuan Koordinator (minta Koordinator mengisi/ajukan).`);
    }
    if (!input.mulai_aktual || !input.selesai_aktual) errors.push("Jam mulai dan selesai siaran aktual wajib diisi.");
    const shopee = isShopee(L, session.platform_id);
    for (const f of REPORT_FIELDS) {
      const req = f.required === true || (f.required === "shopee" && shopee) || (f.required === "iklan" && input.ada_iklan);
      if (req && (v[f.key] === null || v[f.key] === undefined)) errors.push(`${f.label} wajib diisi.`);
    }
    if (products.length && !input.products.some((p) => p.product_id)) errors.push("Pilih minimal 1 dari 3 produk terlaris (dari katalog).");
    errors.push(...validateLogic(v, products));
    temuan = await detectAnomaly(session, v);
  } else {
    errors.push(...validateLogic(v, products));
  }
  if (input.mulai_aktual && input.selesai_aktual && input.selesai_aktual <= input.mulai_aktual) {
    errors.push("Jam selesai aktual harus setelah jam mulai.");
  }
  const ids = input.products.map((p) => p.product_id).filter(Boolean);
  if (new Set(ids).size !== ids.length) errors.push("Produk terlaris tidak boleh dipilih dua kali.");

  return serialize(`report:${sessionId}`, async () => {
    const existing = await reportForSession(sessionId, true);
    await assertNotLocked(session);
    if (existing?.sumber === "seller_center" && !verifier) throw new RuleError("Angka laporan ini sudah diambil dari file Seller Center (acuan final). Minta Koordinator bila perlu diubah.");
    if (existing?.status === "diverifikasi") throw new RuleError("Laporan sudah diverifikasi dan terkunci. Koreksi lewat Catatan Manual (M9).");
    if (existing?.status === "diajukan" && !verifier) throw new RuleError("Laporan sudah diajukan dan menunggu verifikasi. Minta Koordinator mengembalikan jika perlu diubah.");

    const existingEvidence = existing ? await where("report_evidence", (e) => e.report_id === existing.id) : [];
    const jumlahBukti = existingEvidence.length + input.files.length;
    if (input.files.length + existingEvidence.length > MAX_BUKTI_LAPORAN) errors.push(`Screenshot maksimal ${MAX_BUKTI_LAPORAN} gambar.`);
    if (submit) {
      if (temuan.length && !input.catatan.trim()) {
        errors.push(`Angka berbeda jauh dari rata-rata 4 minggu (${temuan.map((t) => t.metrik).join(", ")}). Wajib isi catatan penjelasan.`);
      }
      if ((await screenshotRequired(session, existing, temuan)) && jumlahBukti < MIN_BUKTI_WAJIB) {
        errors.push(jumlahBukti === 0
          ? "Screenshot dashboard sesi wajib diunggah untuk laporan ini: minimal 2 foto (ringkasan angka dan daftar produk)."
          : "Screenshot belum lengkap: minimal 2 foto (ringkasan angka dan daftar produk). Tambahkan foto daftar produk.");
      }
    }
    if (errors.length) throw new RuleError(errors.join("\n"));

    const prevAnomali = anomaliOf(existing);
    const anomali: Anomali = { ...prevAnomali, temuan: submit ? temuan : prevAnomali.temuan };
    const data: Partial<Row<"live_reports">> = {
      ...(Object.fromEntries(REPORT_FIELDS.map((f) => [f.key, v[f.key] ?? null])) as Partial<Row<"live_reports">>),
      mulai_aktual: input.mulai_aktual,
      selesai_aktual: input.selesai_aktual,
      sumber_trafik: input.sumber_trafik,
      catatan: input.catatan,
      anomali,
      ada_screenshot: jumlahBukti > 0,
      diisi_oleh: u.id,
      sumber: existing?.sumber || "input",
      ocr_fields: input.ocr_fields ?? {},
    };
    if (submit) {
      const hasOp = assignments.some((a) => a.peran === "op");
      Object.assign(data, {
        status: "diajukan",
        diajukan_at: nowIso(),
        terlambat,
        // Di sesi tanpa OP host mengisi sendiri; dengan OP perlu konfirmasi orang kedua.
        dikonfirmasi_oleh: hasOp ? "" : u.id,
      });
    } else if (!existing || existing.status === "belum_diisi") {
      data.status = "draf";
    }
    const report = existing ? await update("live_reports", existing.id, data, actor) : await insert("live_reports", { session_id: sessionId, ...data, status: data.status ?? "draf" }, actor);

    // Produk terlaris
    const oldProducts = await where("live_report_products", (p) => p.report_id === report.id, { fresh: true });
    if (oldProducts.length) await updateWhere("live_report_products", oldProducts.map((p) => p.id), () => ({ deleted_at: nowIso() }), actor, "hapus");
    await insertMany(
      "live_report_products",
      input.products
        .map((p, i) => ({ ...p, peringkat: i + 1 }))
        .filter((p) => p.product_id)
        .map((p) => ({ report_id: report.id, product_id: p.product_id, peringkat: p.peringkat, qty: p.qty, gmv: p.gmv })),
      actor,
    );
    // Screenshot
    for (const f of input.files) {
      const buf = Buffer.from(await f.arrayBuffer());
      const url = await saveFile(buf, `laporan_${sessionId}_${Date.now()}_${f.name}`, f.type || "image/jpeg");
      await insert("report_evidence", { report_id: report.id, file_url: url, diunggah_oleh: u.id }, actor);
    }
    return { report, temuan, terlambat };
  });
}

/** Konfirmasi orang kedua (host) untuk laporan yang diisi OP. */
export async function confirmReport(u: SessionUser, actor: Actor, sessionId: string) {
  const { mine, verifier } = await sessionAccess(u, sessionId);
  const r = await reportForSession(sessionId, true);
  if (!r || r.status !== "diajukan") throw new RuleError("Belum ada laporan yang diajukan.");
  if (r.dikonfirmasi_oleh) throw new RuleError("Laporan sudah dikonfirmasi.");
  if (!mine && !verifier) throw new RuleError("Anda tidak bertugas di sesi ini.");
  if (r.diisi_oleh === u.id) throw new RuleError("Pengisi laporan tidak bisa mengonfirmasi laporannya sendiri.");
  return update("live_reports", r.id, { dikonfirmasi_oleh: u.id }, actor, "konfirmasi");
}

export async function verifyReports(u: SessionUser, actor: Actor, reportIds: string[], override = false) {
  if (!isTrackerVerifier(u)) throw new RuleError("Hanya Koordinator yang bisa memverifikasi laporan.");
  const skipped: string[] = [];
  const done = await serialize("report-verify", async () => {
    const res = [];
    for (const id of reportIds) {
      const r = await find("live_reports", id, { fresh: true });
      if (!r || r.status !== "diajukan") {
        skipped.push(id);
        continue;
      }
      if (!r.dikonfirmasi_oleh && !override) {
        skipped.push(id);
        continue;
      }
      res.push(
        await update(
          "live_reports",
          id,
          (cur) =>
            cur.status === "diajukan"
              ? {
                  status: "diverifikasi",
                  verified_by: u.id,
                  verified_at: nowIso(),
                  catatan_verifikasi: !cur.dikonfirmasi_oleh ? `${cur.catatan_verifikasi ? cur.catatan_verifikasi + " · " : ""}Diverifikasi tanpa konfirmasi host (jalur manual)` : cur.catatan_verifikasi,
                }
              : null,
          actor,
          "verifikasi",
        ),
      );
    }
    return res;
  });
  return { done, skipped };
}

export async function returnReport(u: SessionUser, actor: Actor, reportId: string, catatan: string, mintaScreenshot: boolean) {
  if (!isTrackerVerifier(u)) throw new RuleError("Hanya Koordinator yang bisa mengembalikan laporan.");
  if (!catatan.trim()) throw new RuleError("Catatan alasan wajib diisi.");
  const r = await find("live_reports", reportId, { fresh: true });
  if (!r) throw new RuleError("Laporan tidak ditemukan.");
  if (r.status === "diverifikasi") throw new RuleError("Laporan sudah terkunci. Koreksi lewat Catatan Manual.");
  const sesi = await find("live_sessions", r.session_id);
  if (sesi) await assertNotLocked(sesi);
  const a = anomaliOf(r);
  const updated = await update(
    "live_reports",
    reportId,
    {
      status: "dikembalikan",
      catatan_verifikasi: catatan,
      dikonfirmasi_oleh: "",
      anomali: mintaScreenshot ? { ...a, diminta_screenshot: true, diminta_oleh: u.id } : a,
    },
    actor,
    "kembalikan",
  );
  const session = await find("live_sessions", r.session_id);
  if (session) {
    const L = await loadLookups();
    const ids = activeAssignments(await all("session_assignments"), session.id).map((x) => x.user_id);
    await notify([...new Set([r.diisi_oleh, ...ids])], "laporan_dikembalikan", { sesi: sessionLabel(session, L), catatan }, { link: `/sesi/${session.id}/laporan` });
  }
  return updated;
}

export async function requestScreenshot(u: SessionUser, actor: Actor, reportId: string) {
  if (!isTrackerVerifier(u)) throw new RuleError("Hanya Koordinator.");
  const r = await find("live_reports", reportId, { fresh: true });
  if (!r) throw new RuleError("Laporan tidak ditemukan.");
  return update("live_reports", reportId, { anomali: { ...anomaliOf(r), diminta_screenshot: true, diminta_oleh: u.id } }, actor);
}

// ── Kejadian dalam sesi ───────────────────────────────────────────────────

export const EVENT_TYPES = [
  { key: "flash_sale_mulai", label: "⚡ Flash sale mulai", product: true },
  { key: "flash_sale_selesai", label: "⏹ Flash sale selesai", product: true },
  { key: "gimmick", label: "🎁 Gimmick" },
  { key: "voucher", label: "🎟 Voucher dibagikan" },
  { key: "gangguan", label: "📶 Gangguan teknis" },
  { key: "peringatan", label: "⚠️ Peringatan platform" },
] as const;

export async function addEvent(u: SessionUser, actor: Actor, sessionId: string, jenis: string, productId: string) {
  const { canFill } = await sessionAccess(u, sessionId);
  if (!canFill) throw new RuleError("Anda tidak bertugas di sesi ini.");
  if (!EVENT_TYPES.some((e) => e.key === jenis)) throw new RuleError("Jenis kejadian tidak dikenal.");
  return insert("live_events", { session_id: sessionId, jenis, product_id: productId, waktu: nowIso(), user_id: u.id }, actor);
}

// ── Metrik turunan ────────────────────────────────────────────────────────

export type Metrics = ReturnType<typeof computeMetrics>;

const div = (a: N, b: N) => (b && nz(b) !== 0 && a !== null && a !== undefined ? nz(a) / nz(b) : null);

export function durationHours(r: Pick<Row<"live_reports">, "mulai_aktual" | "selesai_aktual">, s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at">) {
  const a = r.mulai_aktual || s.mulai_at;
  const b = r.selesai_aktual || s.selesai_at;
  const h = (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;
  return h > 0 ? h : 0;
}

/** Semua metrik hitungan PRD. slotAvgGmvJam = rata-rata GMV/jam slot yang sama (untuk indeks slot). */
export function computeMetrics(
  r: Row<"live_reports">,
  s: Row<"live_sessions">,
  opts: { slotAvgGmvJam?: number | null; target?: number | null } = {},
) {
  const jam = durationHours(r, s);
  const jamTerjadwal = (new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 3_600_000;
  const gmvJam = div(r.gmv, jam);
  const trafik = (r.sumber_trafik ?? {}) as Record<string, number | null>;
  const iklanPct = typeof trafik.iklan === "number" ? trafik.iklan : null;
  return {
    jam,
    gmv_jam: gmvJam,
    pesanan_jam: div(r.pesanan, jam),
    penonton_jam: div(r.views, jam),
    gpm: r.views ? (nz(r.gmv) / nz(r.views)) * 1000 : null,
    ctr: div(r.klik_produk, r.impresi_produk),
    atc_rate: div(r.add_to_cart, r.klik_produk),
    checkout_keranjang: div(r.pesanan, r.add_to_cart),
    konversi: div(r.pesanan, r.views), // L7: pesanan / penonton
    konversi_klik: div(r.pesanan, r.klik_produk),
    aov: div(r.gmv, r.pesanan),
    item_per_pesanan: div(r.item_terjual, r.pesanan),
    engagement_rate: r.views ? (nz(r.likes) + nz(r.komentar) + nz(r.share)) / nz(r.views) : null,
    komentar_per_1000: r.views && r.komentar !== null ? (nz(r.komentar) / nz(r.views)) * 1000 : null,
    follower_per_1000: r.views && r.follower_baru !== null ? (nz(r.follower_baru) / nz(r.views)) * 1000 : null,
    daya_tahan: div(r.avg_concurrent, r.peak_viewers),
    kepatuhan_durasi: jamTerjadwal > 0 ? jam / jamTerjadwal : null,
    roas: r.biaya_iklan ? nz(r.gmv) / nz(r.biaya_iklan) : null,
    porsi_organik: iklanPct !== null ? 1 - iklanPct / 100 : null,
    pencapaian_target: opts.target && gmvJam !== null ? gmvJam / opts.target : null,
    indeks_slot: opts.slotAvgGmvJam && gmvJam !== null ? (gmvJam / opts.slotAvgGmvJam) * 100 : null,
  };
}

export const METRIC_LABELS: Record<string, string> = {
  gmv_jam: "GMV per jam", pesanan_jam: "Pesanan per jam", penonton_jam: "Penonton per jam", gpm: "GPM",
  ctr: "CTR produk", atc_rate: "Tingkat add to cart", checkout_keranjang: "Checkout dari keranjang",
  konversi: "Konversi", konversi_klik: "Konversi klik", aov: "AOV", item_per_pesanan: "Item per pesanan",
  engagement_rate: "Engagement rate", komentar_per_1000: "Komentar per 1.000", follower_per_1000: "Follower per 1.000",
  daya_tahan: "Daya tahan penonton", kepatuhan_durasi: "Kepatuhan durasi", roas: "ROAS live",
  porsi_organik: "Porsi GMV organik", pencapaian_target: "Pencapaian target", indeks_slot: "Indeks slot",
};

export const PERCENT_METRICS = new Set(["ctr", "atc_rate", "checkout_keranjang", "konversi", "konversi_klik", "engagement_rate", "daya_tahan", "kepatuhan_durasi", "porsi_organik", "pencapaian_target"]);

/** Rata-rata GMV/jam per slot (brand+platform+jam mulai) dari laporan terverifikasi. */
export function slotAverages(reports: Row<"live_reports">[], sessions: Map<string, Row<"live_sessions">>) {
  const acc = new Map<string, { gmv: number; jam: number }>();
  for (const r of reports) {
    if (r.status !== "diverifikasi") continue;
    const s = sessions.get(r.session_id);
    if (!s) continue;
    const k = slotKey(s);
    const cur = acc.get(k) ?? { gmv: 0, jam: 0 };
    cur.gmv += nz(r.gmv);
    cur.jam += durationHours(r, s);
    acc.set(k, cur);
  }
  return new Map([...acc].map(([k, v]) => [k, v.jam > 0 ? v.gmv / v.jam : null]));
}

/** Biaya live per GMV (fee host + OP ÷ GMV). Tidak pernah dikembalikan untuk OP atau host (aturan 16). */
export async function liveCostPerGmv(u: SessionUser, sessionId: string): Promise<number | null> {
  if (isOpOnly(u) || !hasRole(u, "super_admin", "manager", "brand_approval", "finance")) return null;
  const r = await reportForSession(sessionId);
  if (!r || !r.gmv) return null;
  const asg = new Set((await where("session_assignments", (a) => a.session_id === sessionId)).map((a) => a.id));
  const fee = (await where("payment_items", (p) => !p.batal && asg.has(p.assignment_id))).reduce((a, p) => a + nz(p.nominal), 0);
  return fee ? fee / r.gmv : null;
}

// ── Pengingat laporan dan rekonsiliasi ────────────────────────────────────

/** Sesi selesai lewat batas menit tanpa laporan yang diajukan. */
export async function sessionsMissingReport(u: SessionUser) {
  const settings = await getSettings();
  const batas = Number(settings.tracker_batas_menit) * 60_000;
  const [sessions, reports, assignments] = await Promise.all([all("live_sessions"), all("live_reports"), all("session_assignments")]);
  const byS = new Map(reports.map((r) => [r.session_id, r]));
  const now = Date.now();
  return sessions
    .filter((s) => (u.brandIds === "all" || u.brandIds.includes(s.brand_id)) && !["batal", "kosong"].includes(s.status))
    .filter((s) => new Date(s.selesai_at).getTime() + batas < now && new Date(s.selesai_at).getTime() > now - 14 * 86_400_000)
    .filter((s) => activeAssignments(assignments, s.id).length > 0)
    .filter((s) => {
      const r = byS.get(s.id);
      return !r || ["belum_diisi", "draf", "dikembalikan"].includes(r.status);
    })
    .sort((a, b) => b.selesai_at.localeCompare(a.selesai_at));
}

export async function remindMissing(sessionIds: string[]) {
  const [assignments, sessions] = await Promise.all([all("session_assignments"), all("live_sessions")]);
  const L = await loadLookups();
  const koord = await usersWithRole("koordinator");
  for (const id of sessionIds) {
    const s = sessions.find((x) => x.id === id);
    if (!s) continue;
    const ids = activeAssignments(assignments, id).map((a) => a.user_id);
    await notify([...ids, ...koord], "laporan_belum_diisi", { sesi: sessionLabel(s, L) }, { link: `/sesi/${id}/laporan` });
  }
}

export type Reconciliation = {
  tanggal: string;
  brand_id: string;
  platform_id: string;
  gmv_seller_center: number;
  gmv_tracker: number;
  selisih_pct: number;
};

export async function trackerGmvForDay(tanggal: string, brandId: string, platformId: string) {
  const [sessions, reports] = await Promise.all([all("live_sessions"), all("live_reports")]);
  const ids = new Set(sessions.filter((s) => s.tanggal === tanggal && s.brand_id === brandId && s.platform_id === platformId).map((s) => s.id));
  return reports.filter((r) => ids.has(r.session_id) && ["diajukan", "diverifikasi"].includes(r.status)).reduce((a, r) => a + nz(r.gmv), 0);
}

export async function saveReconciliation(u: SessionUser, actor: Actor, input: { tanggal: string; brand_id: string; platform_id: string; gmv_seller_center: number }) {
  if (!isTrackerVerifier(u)) throw new RuleError("Hanya Koordinator.");
  const gmv_tracker = await trackerGmvForDay(input.tanggal, input.brand_id, input.platform_id);
  const base = input.gmv_seller_center || 0;
  const selisih_pct = base ? Math.abs(gmv_tracker - base) / base : gmv_tracker ? 1 : 0;
  const data: Reconciliation = { ...input, gmv_tracker, selisih_pct };
  return insert(
    "api_sync_logs",
    { integration_account_id: "rekonsiliasi", live_id_platform: `${input.tanggal}|${input.brand_id}|${input.platform_id}`, session_id: "", data_mentah: data, status: selisih_pct > 0.05 ? "tidak_cocok" : "cocok", waktu: nowIso() },
    actor,
  );
}

export async function reconciliations(u: SessionUser) {
  const logs = await where("api_sync_logs", (l) => l.integration_account_id === "rekonsiliasi");
  return logs
    .map((l) => ({ ...l, data: l.data_mentah as Reconciliation }))
    .filter((l) => l.data && (u.brandIds === "all" || u.brandIds.includes(l.data.brand_id)))
    .sort((a, b) => b.data.tanggal.localeCompare(a.data.tanggal) || b.created_at.localeCompare(a.created_at));
}
