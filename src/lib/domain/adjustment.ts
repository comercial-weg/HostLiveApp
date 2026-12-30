import "server-only";
import { assertNotLocked } from "./data-status";
import { Actor, RuleError, all, find, findOrThrow, insert, where, nowIso, serialize, update, Row } from "../db";
import { SessionUser, canSeeBrand, hasRole } from "../rbac";
import { getSettings } from "../settings";
import { notify, usersWithRole } from "../notify";
import { formatNomor, loadLookups, Lookups } from "./common";
import { todayWib, wibParts } from "../time";
import { encrypt } from "../crypto";

/**
 * M9 Catatan manual: satu-satunya jalan mengubah angka di luar hitungan sistem.
 *
 * Penyimpanan data tambahan: tabel `adjustments` tidak punya kolom JSON, jadi
 * data terstruktur (brand, tanggal, perubahan tracker, rekening baru) disimpan
 * di akhir kolom `alasan` sebagai blok `[[DATA:{...}]]`. Gunakan `parseAlasan`
 * untuk memisahkan teks alasan dan datanya; blok ini tidak pernah ditampilkan.
 *
 * Nilai bertanda: kurangi_jam dan potongan disimpan negatif. Catatan balik
 * (pembatalan) memakai jenis yang sama dengan nilai berlawanan dan
 * `membatalkan_id` berisi catatan asal.
 */

export const JENIS_ADJ = {
  tambah_jam: { label: "Tambah jam", uang: true, jam: true, rupiah: false },
  kurangi_jam: { label: "Kurangi jam", uang: true, jam: true, rupiah: false },
  sesi_tanpa_jadwal: { label: "Sesi tanpa jadwal", uang: true, jam: true, rupiah: false },
  tarif_khusus: { label: "Tarif khusus", uang: true, jam: true, rupiah: true },
  bonus: { label: "Bonus / insentif", uang: true, jam: false, rupiah: true },
  potongan: { label: "Potongan / pengembalian", uang: true, jam: false, rupiah: true },
  penggantian_biaya: { label: "Penggantian biaya", uang: true, jam: false, rupiah: true },
  koreksi_tracker: { label: "Koreksi data tracker", uang: false, jam: false, rupiah: false },
  pengecualian_jadwal: { label: "Pengecualian aturan jadwal", uang: false, jam: false, rupiah: false },
  insiden: { label: "Pelanggaran / insiden", uang: false, jam: false, rupiah: false },
  keberatan: { label: "Keberatan atas hitungan", uang: true, jam: true, rupiah: true },
  ubah_rekening: { label: "Perubahan rekening", uang: false, jam: false, rupiah: false },
  // Revisi poin 15: diajukan Host in-house/OP sendiri dari sesi Payday/midnight sale.
  lembur_payday: { label: "Lembur Payday / midnight sale", uang: true, jam: true, rupiah: false },
  transport_payday: { label: "Transport & makan Payday/Twindate", uang: true, jam: false, rupiah: true },
} as const;

/** Jenis yang diajukan lewat form Payday, bukan form catatan manual umum. */
export const JENIS_PAYDAY = new Set<string>(["lembur_payday", "transport_payday"]);
export type JenisAdj = keyof typeof JENIS_ADJ;

/** Field live_reports yang boleh dikoreksi lewat koreksi_tracker. */
export const KOREKSI_FIELDS = [
  "views", "penonton_unik", "peak_viewers", "avg_concurrent", "likes", "komentar", "share",
  "follower_baru", "impresi_produk", "klik_produk", "add_to_cart", "pesanan", "pembeli",
  "item_terjual", "gmv", "biaya_iklan", "voucher_diklaim", "voucher_dipakai",
  "jumlah_flash_sale", "menit_gangguan", "jumlah_peringatan",
] as const;

export type AdjData = {
  brand_id?: string;
  tanggal?: string;
  perubahan?: Record<string, number>;
  rekening?: { bank: string; no_rekening: string; nama_rekening: string };
  transport?: number;
  makan?: number;
};

const DATA_RE = /\n?\[\[DATA:(\{[\s\S]*\})\]\]\s*$/;

export function parseAlasan(alasan: string): { teks: string; data: AdjData } {
  const m = DATA_RE.exec(alasan || "");
  if (!m) return { teks: alasan || "", data: {} };
  try {
    return { teks: alasan.replace(DATA_RE, ""), data: JSON.parse(m[1]) };
  } catch {
    return { teks: alasan, data: {} };
  }
}

export function buildAlasan(teks: string, data: AdjData) {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== ""));
  return Object.keys(clean).length ? `${teks}\n[[DATA:${JSON.stringify(clean)}]]` : teks;
}

export function jenisLabel(j: string) {
  return JENIS_ADJ[j as JenisAdj]?.label ?? j;
}

export function hasMoneyEffect(a: Row<"adjustments">) {
  const j = JENIS_ADJ[a.jenis as JenisAdj];
  return !!j?.uang && (!!a.nilai_jam || !!a.nilai_rupiah);
}

/**
 * Brand catatan: sesi penugasan → sesi laporan → brand yang dipilih di form
 * (hanya jika memang brand orangnya) → brand pertama orangnya. Brand dari form
 * tidak boleh mengalahkan brand sesi, supaya pengaju tidak bisa mengarahkan
 * catatan ke Brand Approval brand lain.
 */
export async function adjustmentBrand(a: Row<"adjustments">, L?: Lookups): Promise<string> {
  const { data } = parseAlasan(a.alasan);
  if (a.assignment_id) {
    const asg = await find("session_assignments", a.assignment_id);
    const s = asg && (await find("live_sessions", asg.session_id));
    if (s) return s.brand_id;
  }
  if (a.report_id) {
    const r = await find("live_reports", a.report_id);
    const s = r && (await find("live_sessions", r.session_id));
    if (s) return s.brand_id;
  }
  const LL = L ?? (await loadLookups());
  const brands = LL.brandsOf(a.user_id);
  if (data.brand_id && brands.includes(data.brand_id)) return data.brand_id;
  return brands[0] ?? "";
}

/** Tanggal berlaku catatan (untuk masuk periode bayar). */
export async function adjustmentDate(a: Row<"adjustments">): Promise<string> {
  const { data } = parseAlasan(a.alasan);
  if (data.tanggal) return data.tanggal;
  if (a.assignment_id) {
    const asg = await find("session_assignments", a.assignment_id);
    const s = asg && (await find("live_sessions", asg.session_id));
    if (s) return s.tanggal;
  }
  return wibParts(a.created_at).date;
}

export type ApprovalLevel = "koordinator" | "manager" | "rekening";

export async function approvalLevel(a: Row<"adjustments">): Promise<ApprovalLevel> {
  if (a.jenis === "ubah_rekening") return "rekening";
  if (a.jenis === "bonus" || a.jenis === "potongan") return "manager";
  // Catatan balik untuk bonus/potongan ikut level manager.
  const s = await getSettings();
  const jamOk = Math.abs(a.nilai_jam ?? 0) <= Number(s.adjustment_batas_jam_koordinator);
  const rpOk = Math.abs(a.nilai_rupiah ?? 0) <= Number(s.adjustment_batas_rupiah_koordinator);
  return jamOk && rpOk ? "koordinator" : "manager";
}

/** Boleh menyetujui? Pengaju tidak pernah boleh menyetujui catatannya sendiri. */
export async function canDecide(u: SessionUser, a: Row<"adjustments">): Promise<{ ok: boolean; reason?: string }> {
  if (a.status !== "diajukan") return { ok: false, reason: "Catatan tidak berstatus diajukan" };
  if (a.pengaju_id === u.id) return { ok: false, reason: "Pengaju tidak boleh menyetujui catatannya sendiri" };
  if (a.user_id === u.id) return { ok: false, reason: "Tidak boleh menyetujui catatan untuk diri sendiri" };
  if (hasRole(u, "super_admin")) return { ok: true };
  const lvl = await approvalLevel(a);
  if (lvl === "rekening") {
    return hasRole(u, "koordinator", "hr") ? { ok: true } : { ok: false, reason: "Perubahan rekening disetujui Koordinator atau HR" };
  }
  if (lvl === "manager") {
    return hasRole(u, "manager") ? { ok: true } : { ok: false, reason: "Di atas batas Koordinator atau jenis bonus/potongan: butuh Manager Commercial" };
  }
  if (hasRole(u, "manager", "koordinator")) return { ok: true };
  if (hasRole(u, "brand_approval")) {
    const brand = await adjustmentBrand(a);
    return brand && canSeeBrand(u, brand) ? { ok: true } : { ok: false, reason: "Bukan brand Anda" };
  }
  return { ok: false, reason: "Tidak punya hak menyetujui" };
}

export type NewAdjustment = {
  jenis: JenisAdj;
  user_id: string;
  assignment_id?: string;
  report_id?: string;
  request_id?: string;
  period_id?: string;
  nilai_jam?: number | null;
  nilai_rupiah?: number | null;
  alasan: string;
  bukti_url?: string;
  data?: AdjData;
  membatalkan_id?: string;
};

function signed(jenis: string, v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const abs = Math.abs(v);
  return jenis === "kurangi_jam" || jenis === "potongan" ? -abs : abs;
}

export async function createAdjustment(u: SessionUser, input: NewAdjustment, actor: Actor) {
  const meta = JENIS_ADJ[input.jenis];
  if (!meta) throw new RuleError("Jenis catatan tidak dikenal");
  if (!input.user_id) throw new RuleError("Orang wajib diisi");
  if (!input.alasan.trim()) throw new RuleError("Alasan wajib diisi");
  // HR hanya melihat (matriks PRD); Brand Approval hanya untuk orang & sesi di brand-nya.
  const manager = hasRole(u, "super_admin", "manager", "koordinator", "brand_approval");
  const allBrands = hasRole(u, "super_admin", "manager", "koordinator");
  if (!manager && input.user_id !== u.id) throw new RuleError("Host/OP hanya boleh mengajukan untuk dirinya sendiri");
  const LL = await loadLookups();
  const targetBrands = LL.brandsOf(input.user_id);
  if (manager && !allBrands && !targetBrands.some((b) => canSeeBrand(u, b))) throw new RuleError("Orang ini bukan bagian dari brand Anda");
  if (input.data?.brand_id) {
    if (!targetBrands.includes(input.data.brand_id)) throw new RuleError("Brand yang dipilih bukan brand orang ini");
    if (!allBrands && manager && !canSeeBrand(u, input.data.brand_id)) throw new RuleError("Bukan brand Anda");
  }
  // Sesi/laporan yang dirujuk harus milik orang yang dicatat dan (untuk Brand Approval) brand-nya.
  if (input.assignment_id && !input.membatalkan_id) {
    const asg = await find("session_assignments", input.assignment_id);
    if (!asg || asg.user_id !== input.user_id) throw new RuleError("Sesi yang dipilih bukan milik orang ini");
    const ses = await find("live_sessions", asg.session_id);
    if (!allBrands && manager && (!ses || !canSeeBrand(u, ses.brand_id))) throw new RuleError("Sesi ini bukan brand Anda");
  }
  if (input.report_id && !input.membatalkan_id) {
    const rep = await find("live_reports", input.report_id);
    const ses = rep && (await find("live_sessions", rep.session_id));
    if (!rep || !ses) throw new RuleError("Laporan sesi tidak ditemukan");
    const own = (await where("session_assignments", (x) => x.session_id === ses.id && x.user_id === input.user_id)).some((x) => !["batal", "diganti"].includes(x.status));
    if (!own) throw new RuleError("Laporan ini bukan dari sesi orang yang dicatat");
    if (!allBrands && manager && !canSeeBrand(u, ses.brand_id)) throw new RuleError("Laporan ini bukan brand Anda");
  }
  if (!input.membatalkan_id && input.jenis !== "keberatan" && input.jenis !== "transport_payday" && !input.bukti_url) {
    throw new RuleError("Bukti (foto, screenshot, atau chat) wajib diunggah");
  }
  if (["tambah_jam", "kurangi_jam", "tarif_khusus"].includes(input.jenis) && !input.assignment_id && !input.membatalkan_id) {
    throw new RuleError("Pilih sesi (penugasan) yang terkait");
  }
  if (["tambah_jam", "kurangi_jam", "tarif_khusus"].includes(input.jenis) && input.assignment_id) {
    const asg = await find("session_assignments", input.assignment_id);
    if (!asg || asg.user_id !== input.user_id) throw new RuleError("Sesi yang dipilih bukan milik orang ini");
    // Penugasan yang dibatalkan/diganti tidak dibayar, jadi jamnya tidak bisa ditambah atau dikoreksi.
    if (["batal", "diganti"].includes(asg.status)) throw new RuleError(`Penugasan ini berstatus ${asg.status}; pilih sesi yang benar-benar dijalani`);
  }
  if (input.jenis === "koreksi_tracker") {
    if (!input.report_id) throw new RuleError("Pilih laporan sesi yang dikoreksi");
    if (!input.data?.perubahan || !Object.keys(input.data.perubahan).length) throw new RuleError("Isi minimal satu perubahan angka");
  }
  if (input.jenis === "ubah_rekening") {
    const r = input.data?.rekening;
    if (!r?.bank || !r.no_rekening || !r.nama_rekening) throw new RuleError("Bank, nomor, dan nama rekening wajib diisi");
    r.no_rekening = encrypt(r.no_rekening);
  }
  const nilai_jam = meta.jam ? signed(input.jenis, input.nilai_jam) : null;
  const nilai_rupiah = meta.rupiah ? signed(input.jenis, input.nilai_rupiah) : null;
  if (input.jenis !== "keberatan" && meta.uang && !nilai_jam && !nilai_rupiah && !input.membatalkan_id) {
    throw new RuleError(meta.jam ? "Isi nilai jam" : "Isi nilai rupiah");
  }
  if (input.jenis === "sesi_tanpa_jadwal" && !input.data?.tanggal) throw new RuleError("Isi tanggal sesi");
  if (JENIS_PAYDAY.has(input.jenis) && !input.membatalkan_id) {
    if (!input.assignment_id) throw new RuleError("Pilih sesi Payday yang dijalani");
    const dup = (await where("adjustments", (x) => x.jenis === input.jenis && x.assignment_id === input.assignment_id && ["diajukan", "disetujui"].includes(x.status) && !x.membatalkan_id, { fresh: true }));
    if (dup.length) throw new RuleError(`Sesi ini sudah punya pengajuan ${jenisLabel(input.jenis).toLowerCase()} (${dup[0].nomor})`);
  }
  return serialize("adjustment-nomor", async () => {
    const s = await getSettings();
    const existing = (await all("adjustments", { includeDeleted: true, fresh: true })).map((a) => a.nomor);
    const nomor = formatNomor(s.format_nomor_adjustment, existing, { date: todayWib() });
    const row = await insert(
      "adjustments",
      {
        nomor,
        user_id: input.user_id,
        jenis: input.jenis,
        assignment_id: input.assignment_id ?? "",
        report_id: input.report_id ?? "",
        request_id: input.request_id ?? "",
        period_id: input.period_id ?? "",
        nilai_jam: input.membatalkan_id ? (input.nilai_jam ?? null) : nilai_jam,
        nilai_rupiah: input.membatalkan_id ? (input.nilai_rupiah ?? null) : nilai_rupiah,
        alasan: buildAlasan(input.alasan.trim(), input.data ?? {}),
        bukti_url: input.bukti_url ?? "",
        status: "diajukan",
        pengaju_id: u.id,
        approver_id: "",
        approved_at: "",
        membatalkan_id: input.membatalkan_id ?? "",
      },
      actor,
    );
    // Beri tahu calon penyetuju.
    const lvl = await approvalLevel(row);
    const targets =
      lvl === "manager"
        ? await usersWithRole("manager")
        : lvl === "rekening"
          ? [...(await usersWithRole("koordinator")), ...(await usersWithRole("hr"))]
          : await usersWithRole("koordinator");
    await notify(targets.filter((id) => id !== u.id), "adjustment_menunggu", { nomor, jenis: jenisLabel(row.jenis) }, { link: `/penyesuaian/${row.id}`, external: false });
    return row;
  });
}

export async function decideAdjustment(u: SessionUser, id: string, keputusan: "disetujui" | "ditolak", catatan: string, actor: Actor) {
  const a = await findOrThrow("adjustments", id);
  const chk = await canDecide(u, a);
  if (!chk.ok) throw new RuleError(chk.reason);
  if (keputusan === "ditolak" && !catatan.trim()) throw new RuleError("Isi alasan penolakan");
  if (keputusan === "disetujui" && a.jenis === "koreksi_tracker" && a.report_id) {
    const rep = await find("live_reports", a.report_id);
    const ses = rep ? await find("live_sessions", rep.session_id) : null;
    if (ses) await assertNotLocked(ses);
  }
  const { teks, data } = parseAlasan(a.alasan);
  const updated = await update(
    "adjustments",
    id,
    (cur) =>
      cur.status === "diajukan"
        ? {
            status: keputusan,
            approver_id: u.id,
            approved_at: nowIso(),
            alasan: catatan.trim() ? buildAlasan(`${teks}\n— Catatan penyetuju: ${catatan.trim()}`, data) : cur.alasan,
          }
        : null,
    actor,
    keputusan === "disetujui" ? "setujui" : "tolak",
  );
  if (updated.status !== keputusan) throw new RuleError("Catatan sudah diputuskan orang lain");

  if (keputusan === "disetujui") {
    if (a.jenis === "koreksi_tracker" && a.report_id && data.perubahan) {
      const allowed = new Set<string>(KOREKSI_FIELDS);
      const patch = Object.fromEntries(Object.entries(data.perubahan).filter(([k]) => allowed.has(k)));
      await update("live_reports", a.report_id, patch as Partial<Row<"live_reports">>, actor, `koreksi ${a.nomor}`);
    }
    if (a.jenis === "ubah_rekening" && data.rekening) {
      const prof = (await all("worker_profiles", { fresh: true })).find((p) => p.user_id === a.user_id);
      const patch = { bank: data.rekening.bank, no_rekening: encrypt(data.rekening.no_rekening), nama_rekening: data.rekening.nama_rekening };
      if (prof) await update("worker_profiles", prof.id, patch, actor, `ubah rekening ${a.nomor}`);
      else await insert("worker_profiles", { user_id: a.user_id, ...patch }, actor);
    }
  }
  await notify([a.user_id, a.pengaju_id], "adjustment_diputuskan", { nomor: a.nomor, keputusan }, { link: `/penyesuaian/${id}`, external: false });
  return updated;
}

/** Pengaju menarik catatan yang belum diputuskan. */
export async function withdrawAdjustment(u: SessionUser, id: string, actor: Actor) {
  const a = await findOrThrow("adjustments", id);
  if (a.status !== "diajukan") throw new RuleError("Hanya catatan berstatus diajukan yang bisa ditarik");
  if (a.pengaju_id !== u.id && !hasRole(u, "super_admin")) throw new RuleError("Hanya pengaju yang bisa menarik catatan");
  return update("adjustments", id, { status: "dibatalkan" }, actor, "tarik");
}

/** Catatan yang sudah disetujui tidak dihapus; pembatalan lewat catatan balik. */
export async function reverseAdjustment(u: SessionUser, id: string, alasan: string, actor: Actor) {
  const a = await findOrThrow("adjustments", id);
  if (a.status !== "disetujui") throw new RuleError("Hanya catatan yang disetujui yang bisa dibatalkan dengan catatan balik");
  if (a.membatalkan_id) throw new RuleError("Catatan balik tidak bisa dibatalkan lagi");
  if (!JENIS_ADJ[a.jenis as JenisAdj]?.uang) throw new RuleError("Catatan tanpa efek uang tidak perlu dibatalkan; buat catatan baru jika perlu");
  const already = (await all("adjustments", { fresh: true })).find((x) => x.membatalkan_id === id && ["diajukan", "disetujui"].includes(x.status));
  if (already) throw new RuleError(`Sudah ada catatan balik ${already.nomor}`);
  if (!hasRole(u, "super_admin", "manager", "koordinator")) throw new RuleError("Tidak punya hak membuat catatan balik");
  const { data } = parseAlasan(a.alasan);
  return createAdjustment(
    u,
    {
      jenis: a.jenis as JenisAdj,
      user_id: a.user_id,
      assignment_id: a.assignment_id,
      report_id: a.report_id,
      period_id: a.period_id,
      nilai_jam: a.nilai_jam !== null ? -a.nilai_jam : null,
      nilai_rupiah: a.nilai_rupiah !== null ? -a.nilai_rupiah : null,
      alasan: `Pembatalan ${a.nomor}: ${alasan}`,
      data: { brand_id: data.brand_id, tanggal: data.tanggal },
      membatalkan_id: a.id,
    },
    actor,
  );
}
