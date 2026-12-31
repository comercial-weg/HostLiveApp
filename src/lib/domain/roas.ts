import "server-only";
import { all, Row } from "../db";
import { SessionUser, canSeeBrand, hasRole } from "../rbac";
import { addDays, mondayOf, todayWib } from "../time";
import { parseAlasan } from "./adjustment";
import { workerKind } from "./common";
import { eventLabel, eventRules } from "./event-label";
import { hitungLemburMinggu, lemburSettings, menitHadir, type SesiAbsen } from "./lembur";
import { linesForAssignment, loadCtx, type Ctx } from "./payment";
import { isActiveAssignment } from "./schedule";

/**
 * Brief Fitur ROAS Live (30 Des 2026).
 * ROAS live = GMV live ÷ total biaya yang dicentang; rasio biaya = total biaya ÷ GMV × 100%.
 * Server menghitung nilai tiap item; centang dan hitung ulang terjadi di peramban.
 */

export type RoasFilter = { from: string; to: string; brand: string; platform: string; studio: string; reguler: boolean };

export type RoasItem = {
  kode: string;
  label: string;
  /** Kondisi centang saat halaman pertama kali dibuka. */
  awal: boolean;
  /** null = "Belum ada data" (berbeda dengan Rp0). */
  nilai: number | null;
  rincian: string;
};

export type RoasGajiOrang = { user_id: string; nama: string; gaji_bulanan: number; jam: number; nilai: number };
export type RoasHost = { user_id: string; nama: string; gmv: number; biaya: Record<string, number> };

export type RoasResult = {
  filter: RoasFilter;
  gmv: number;
  sesi: number;
  sesiTerverifikasi: number;
  diskon: number | null;
  items: RoasItem[];
  catatan: string[];
  /** Hanya untuk pengguna yang boleh melihat gaji; untuk yang lain tidak pernah dikirim. */
  gajiPerOrang?: RoasGajiOrang[];
  perHost?: RoasHost[];
};

export const KOMPONEN_OPERASIONAL: Record<string, string> = { listrik: "Listrik", internet: "Internet", cuci_ac: "Cuci AC", perawatan: "Perawatan" };

export type ItemTambahan = { kode: string; label: string; awal: boolean };

export function parseItemTambahan(v: string): ItemTambahan[] {
  try {
    const arr = JSON.parse(v || "[]");
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x.kode === "string" && typeof x.label === "string").map((x) => ({ kode: x.kode, label: x.label, awal: !!x.awal })) : [];
  } catch {
    return [];
  }
}

/** Kerahasiaan gaji (bagian 6): Finance, HR, Super Admin, dan pengguna yang diberi izin di Pengaturan. */
export function canSeeGaji(u: SessionUser, settings: Record<string, string>, user?: Pick<Row<"users">, "email" | "no_wa">) {
  // Jawaban Rafly 31 Des (no. 10): Finance, HR, Super Admin, dan koordinator host live boleh melihat gaji per orang.
  if (hasRole(u, "super_admin", "finance", "hr", "koordinator")) return true;
  const izin = (settings.gaji_boleh_lihat || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!izin.length || !user) return false;
  return izin.includes((user.email || "").toLowerCase()) || izin.includes((user.no_wa || "").replace(/\D/g, ""));
}

export function canSeeRoas(u: SessionUser) {
  return hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr");
}

export function canEditRoasCosts(u: SessionUser) {
  return hasRole(u, "super_admin", "koordinator", "manager", "finance");
}

const daysBetween = (a: string, b: string) => Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86_400_000) + 1;
const daysInMonth = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
const overlap = (a1: string, a2: string, b1: string, b2: string) => {
  const s = a1 > b1 ? a1 : b1;
  const e = a2 < b2 ? a2 : b2;
  return s <= e ? daysBetween(s, e) : 0;
};

/** Potong rentang [from, to] per bulan kalender. */
export function monthSegments(from: string, to: string) {
  const out: { ym: string; from: string; to: string; hari: number; hariBulan: number }[] = [];
  let cur = from;
  while (cur <= to) {
    const ym = cur.slice(0, 7);
    const end = `${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;
    const segTo = end < to ? end : to;
    out.push({ ym, from: cur, to: segTo, hari: daysBetween(cur, segTo), hariBulan: daysInMonth(ym) });
    cur = addDays(segTo, 1);
  }
  return out;
}

const jamTerjadwal = (s: Row<"live_sessions">) => Math.max(0, (new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 3_600_000);

export function gajiBerlaku(salaries: Row<"worker_salaries">[], userId: string, date: string) {
  return salaries
    .filter((x) => x.user_id === userId && !x.deleted_at && x.berlaku_mulai <= date)
    .sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai) || String(b.created_at).localeCompare(String(a.created_at)))[0];
}

/**
 * Lembur per penugasan (bagian 3). Batas mingguan dihitung dari SEMUA sesi karyawan itu dalam
 * minggu Senin–Minggu (bukan hanya yang lolos filter), lalu menit di atas batas dibagi ke sesi
 * reguler minggu itu sesuai porsi menitnya; menit di hari libur nasional milik sesi itu sendiri.
 * Satu menit hanya dihitung sekali.
 */
export function lemburPerPenugasan(ctx: Ctx, dari: string, sampai: string) {
  const st = lemburSettings(ctx.settings);
  const logsBy = new Map<string, Row<"attendance_logs">[]>();
  for (const l of ctx.logs) logsBy.set(l.assignment_id, [...(logsBy.get(l.assignment_id) ?? []), l]);
  const start = mondayOf(dari);
  const end = addDays(mondayOf(sampai), 6);
  const groups = new Map<string, { a: Row<"session_assignments">; x: SesiAbsen }[]>();
  for (const a of ctx.assignments) {
    if (a.peran !== "host" || !isActiveAssignment(a)) continue;
    const s = ctx.session.get(a.session_id);
    if (!s || s.status === "batal" || s.tanggal < start || s.tanggal > end) continue;
    if (workerKind(a.user_id, ctx.L, "host").status_kerja !== "inhouse") continue;
    const m = menitHadir(logsBy.get(a.id) ?? []);
    if (!m) continue;
    const k = `${a.user_id}|${mondayOf(s.tanggal)}`;
    groups.set(k, [...(groups.get(k) ?? []), { a, x: { brand_id: s.brand_id, tanggal: s.tanggal, menit: m } }]);
  }
  const out = new Map<string, number>(); // assignment_id → menit lembur
  for (const [k, list] of groups) {
    const [userId, monday] = k.split("|");
    const w = hitungLemburMinggu(userId, monday, list.map((v) => v.x), ctx.L, st);
    for (const { a, x } of list) {
      const libur = st.libur.has(x.tanggal);
      const menit = libur ? x.menit : w.menitReguler ? (w.menitLebih * x.menit) / w.menitReguler : 0;
      if (menit > 0) out.set(a.id, menit);
    }
  }
  return { menit: out, tarif: st.tarif };
}

export async function computeRoas(u: SessionUser, f: RoasFilter, me?: Pick<Row<"users">, "email" | "no_wa">): Promise<RoasResult> {
  const [ctx, salaries, costs] = await Promise.all([loadCtx(), all("worker_salaries"), all("roas_costs")]);
  const rules = eventRules(ctx.settings);
  const cj = new Map(ctx.campaigns.map((c) => [c.id, c.jenis]));
  const brandOk = (b: string) => (!f.brand || b === f.brand) && (u.brandIds === "all" || canSeeBrand(u, b));
  const sessionOk = (s: Row<"live_sessions">) =>
    s.status !== "batal" &&
    brandOk(s.brand_id) &&
    (!f.platform || s.platform_id === f.platform) &&
    (!f.studio || s.studio_id === f.studio) &&
    (!f.reguler || !eventLabel(s, cj, rules));
  const inRange = (s: Row<"live_sessions">) => s.tanggal >= f.from && s.tanggal <= f.to;
  const sessions = ctx.sessions.filter((s) => inRange(s) && sessionOk(s));
  const sIds = new Set(sessions.map((s) => s.id));
  const catatan: string[] = [];

  // GMV: laporan terverifikasi (data final). Pemetaan kolom Shopee "Pesanan Siap Dikirim" /
  // TikTok "GMV LIVE" mengikuti impor Seller Center (Spesifikasi L6, kelompok 2).
  let gmv = 0;
  let verified = 0;
  let iklanLaporan = 0;
  let adaIklanLaporan = false;
  const gmvSesi = new Map<string, number>();
  for (const s of sessions) {
    const r = ctx.reportBySession.get(s.id);
    if (r?.status !== "diverifikasi") continue;
    verified++;
    gmv += r.gmv ?? 0;
    gmvSesi.set(s.id, r.gmv ?? 0);
    if (r.biaya_iklan !== null && r.biaya_iklan !== undefined && String(r.biaya_iklan) !== "") {
      adaIklanLaporan = true;
      iklanLaporan += Number(r.biaya_iklan) || 0;
    }
  }
  if (sessions.length > verified) catatan.push(`${sessions.length - verified} dari ${sessions.length} sesi belum punya laporan terverifikasi; GMV-nya belum dihitung.`);

  const perHost = new Map<string, RoasHost>();
  const host = (id: string) => perHost.get(id) ?? perHost.set(id, { user_id: id, nama: ctx.L.userName(id), gmv: 0, biaya: {} }).get(id)!;
  const addBiaya = (id: string, kode: string, v: number) => {
    const h = host(id);
    h.biaya[kode] = (h.biaya[kode] ?? 0) + v;
  };
  // GMV per host (Spesifikasi H3): sesi multi-host dibagi sesuai porsi jam di jadwal, lalu jam absen, lalu rata.
  let nBagiRata = 0;
  const logsAll = new Map<string, Row<"attendance_logs">[]>();
  for (const l of ctx.logs) logsAll.set(l.assignment_id, [...(logsAll.get(l.assignment_id) ?? []), l]);
  for (const s of sessions) {
    const g = gmvSesi.get(s.id);
    if (!g) continue;
    const hosts = ctx.assignments.filter((a) => a.session_id === s.id && a.peran === "host" && isActiveAssignment(a));
    const porsi = hosts.map((a) => a.porsi_jam ?? 0);
    const absen = hosts.map((a) => menitHadir(logsAll.get(a.id) ?? []) ?? 0);
    const basis = porsi.some((v) => v > 0) ? porsi : absen.some((v) => v > 0) ? absen : hosts.map(() => 1);
    if (hosts.length > 1 && basis.every((v) => v === 1) && !porsi.some((v) => v > 0) && !absen.some((v) => v > 0)) nBagiRata++;
    const tot = basis.reduce((t, v) => t + v, 0) || 1;
    hosts.forEach((a, i) => (host(a.user_id).gmv += (g * basis[i]) / tot));
  }

  // ── Gaji host karyawan ────────────────────────────────────────────────────
  // Gaji sebulan × (hari periode ÷ hari dalam bulan) × (jam host di cakupan ÷ total jam host).
  const logsBy = new Map<string, Row<"attendance_logs">[]>();
  for (const l of ctx.logs) logsBy.set(l.assignment_id, [...(logsBy.get(l.assignment_id) ?? []), l]);
  const jamAbsen = (a: Row<"session_assignments">) => (menitHadir(logsBy.get(a.id) ?? []) ?? 0) / 60;
  const inhouseHost = (a: Row<"session_assignments">) => a.peran === "host" && isActiveAssignment(a) && workerKind(a.user_id, ctx.L, "host").status_kerja === "inhouse";
  let gaji = 0;
  let gajiAda = false;
  const tanpaGaji = new Set<string>();
  const gajiOrang = new Map<string, RoasGajiOrang>();
  for (const seg of monthSegments(f.from, f.to)) {
    const total = new Map<string, number>();
    const cakupan = new Map<string, number>();
    for (const a of ctx.assignments) {
      if (!inhouseHost(a)) continue;
      const s = ctx.session.get(a.session_id);
      if (!s || s.status === "batal" || s.tanggal < seg.from || s.tanggal > seg.to) continue;
      const j = jamAbsen(a);
      if (!j) continue;
      total.set(a.user_id, (total.get(a.user_id) ?? 0) + j);
      if (sessionOk(s)) cakupan.set(a.user_id, (cakupan.get(a.user_id) ?? 0) + j);
    }
    for (const [uid, jam] of cakupan) {
      const sal = gajiBerlaku(salaries, uid, seg.to);
      if (!sal?.gaji_bulanan) {
        tanpaGaji.add(uid);
        continue;
      }
      gajiAda = true;
      const v = sal.gaji_bulanan * (seg.hari / seg.hariBulan) * (jam / (total.get(uid) || jam));
      gaji += v;
      addBiaya(uid, "gaji", v);
      const g = gajiOrang.get(uid) ?? { user_id: uid, nama: ctx.L.userName(uid), gaji_bulanan: sal.gaji_bulanan, jam: 0, nilai: 0 };
      g.jam += jam;
      g.nilai += v;
      gajiOrang.set(uid, g);
    }
  }
  if (tanpaGaji.size) catatan.push(`${tanpaGaji.size} host karyawan belum punya data gaji: ${[...tanpaGaji].map(ctx.L.userName).join(", ")}.`);

  // ── Fee freelance: jam sesuai jadwal × tarif (tier) ───────────────────────
  let fee = 0;
  let jamFee = 0;
  const tanpaTarif = new Set<string>();
  for (const a of ctx.assignments) {
    if (!sIds.has(a.session_id) || !isActiveAssignment(a)) continue;
    const { lines, kind } = linesForAssignment(a, ctx);
    if (kind.status_kerja !== "freelance") continue;
    for (const ln of lines) {
      if (!ln.rate) {
        tanpaTarif.add(ln.missing ?? ln.jenis_jam);
        continue;
      }
      const v = (ln.menit / 60) * (ln.rate.nilai ?? 0);
      fee += v;
      jamFee += ln.menit / 60;
      addBiaya(a.user_id, "freelance", v);
    }
  }
  if (tanpaTarif.size) catatan.push(`Tarif belum ada: ${[...tanpaTarif].join(", ")}.`);

  // ── Lembur karyawan (estimasi) ───────────────────────────────────────────
  const lb = lemburPerPenugasan(ctx, f.from, f.to);
  let menitLembur = 0;
  for (const [aid, m] of lb.menit) {
    const a = ctx.assignment.get(aid)!;
    if (!sIds.has(a.session_id)) continue;
    menitLembur += m;
    addBiaya(a.user_id, "lembur", (m / 60) * lb.tarif);
  }
  const lembur = (menitLembur / 60) * lb.tarif;

  // ── Transport & makan: pengajuan yang disetujui ──────────────────────────
  let transport = 0;
  let nTransport = 0;
  for (const adj of ctx.adjustments) {
    if (adj.jenis !== "transport_payday" || adj.status !== "disetujui" || adj.deleted_at) continue;
    const asg = adj.assignment_id ? ctx.assignment.get(adj.assignment_id) : undefined;
    const s = asg ? ctx.session.get(asg.session_id) : undefined;
    const tgl = parseAlasan(adj.alasan).data.tanggal || s?.tanggal || "";
    if (!tgl || tgl < f.from || tgl > f.to) continue;
    if (s) {
      if (!sessionOk(s)) continue;
    } else if (f.brand || f.platform || f.studio || f.reguler) {
      // Tanpa sesi terkait: ikut bila orang itu punya sesi yang lolos filter pada tanggal tersebut.
      const sesiHari = ctx.assignments
        .filter((a) => a.user_id === adj.user_id && isActiveAssignment(a))
        .map((a) => ctx.session.get(a.session_id))
        .filter((x): x is Row<"live_sessions"> => !!x && x.tanggal === tgl && x.status !== "batal");
      if (!sesiHari.some(sessionOk)) continue;
    }
    transport += adj.nilai_rupiah ?? 0;
    nTransport++;
    addBiaya(adj.user_id, "transport", adj.nilai_rupiah ?? 0);
  }

  // ── Biaya manual: prorata hari ───────────────────────────────────────────
  const liveCost = costs.filter((c) => !c.deleted_at);
  const prorata = (c: Row<"roas_costs">) => {
    const mulai = c.mulai;
    const selesai = c.selesai || c.mulai;
    const hari = overlap(f.from, f.to, mulai, selesai);
    return hari ? (c.nominal ?? 0) * (hari / daysBetween(mulai, selesai)) * porsiGlobal(c) : 0;
  };
  // Biaya untuk "semua brand/platform" dibagi sesuai porsi jam terjadwal sesi yang lolos filter,
  // supaya satu biaya global tidak terhitung penuh di setiap brand.
  const porsiGlobal = (c: Row<"roas_costs">) => {
    const perlu = (!c.brand_id && (f.brand || f.reguler)) || (!c.platform_id && (f.platform || f.reguler)) || (!c.studio_id && f.studio);
    if (!perlu) return 1;
    const from = c.mulai > f.from ? c.mulai : f.from;
    const to = (c.selesai || c.mulai) < f.to ? c.selesai || c.mulai : f.to;
    const di = ctx.sessions.filter((x) => x.status !== "batal" && x.tanggal >= from && x.tanggal <= to && (!c.brand_id || x.brand_id === c.brand_id) && (!c.platform_id || x.platform_id === c.platform_id) && (!c.studio_id || x.studio_id === c.studio_id));
    const tot = di.reduce((t, x) => t + jamTerjadwal(x), 0);
    return tot ? di.filter(sessionOk).reduce((t, x) => t + jamTerjadwal(x), 0) / tot : 0;
  };
  const cocokBP = (c: Row<"roas_costs">) => (!c.brand_id || !f.brand || c.brand_id === f.brand) && (!c.platform_id || !f.platform || c.platform_id === f.platform) && (!c.brand_id || u.brandIds === "all" || canSeeBrand(u, c.brand_id));

  // Operasional studio: per bulan per studio × (hari periode ÷ hari bulan). Bila filter brand/platform/
  // reguler aktif, dibagi sesuai porsi jam terjadwal sesi yang lolos filter di studio itu.
  let operasional = 0;
  let opsAda = false;
  const sebagian = !!(f.brand || f.platform || f.reguler);
  for (const c of liveCost.filter((x) => x.jenis === "operasional")) {
    if (f.studio && c.studio_id !== f.studio) continue;
    const ym = c.mulai.slice(0, 7);
    const seg = monthSegments(f.from, f.to).find((x) => x.ym === ym);
    if (!seg) continue;
    opsAda = true;
    let porsi = 1;
    if (sebagian) {
      const di = ctx.sessions.filter((s) => s.studio_id === c.studio_id && s.status !== "batal" && s.tanggal >= seg.from && s.tanggal <= seg.to);
      const tot = di.reduce((t, s) => t + jamTerjadwal(s), 0);
      const ok = di.filter(sessionOk).reduce((t, s) => t + jamTerjadwal(s), 0);
      porsi = tot ? ok / tot : 0;
    }
    operasional += (c.nominal ?? 0) * (seg.hari / seg.hariBulan) * porsi;
  }

  // Iklan live: biaya iklan dari laporan sesi + input manual (prorata hari).
  const iklanManual = liveCost.filter((x) => x.jenis === "iklan" && cocokBP(x));
  const iklan = iklanLaporan + iklanManual.reduce((t, c) => t + prorata(c), 0);
  const iklanAda = adaIklanLaporan || iklanManual.some((c) => prorata(c) > 0);

  // Diskon & voucher: sudah terpotong dari GMV → info saja.
  const diskonRows = liveCost.filter((x) => x.jenis === "diskon" && cocokBP(x));
  const diskonAda = diskonRows.some((c) => prorata(c) > 0);
  const diskon = diskonAda ? diskonRows.reduce((t, c) => t + prorata(c), 0) : null;

  const items: RoasItem[] = [
    { kode: "gaji", label: "Gaji host karyawan", awal: true, nilai: gajiAda ? gaji : null, rincian: "Gaji sebulan × hari periode ÷ hari bulan × porsi jam di cakupan" },
    { kode: "freelance", label: "Fee freelance", awal: true, nilai: fee, rincian: `${Math.round(jamFee * 10) / 10} jam terjadwal × tarif/tier` },
    { kode: "lembur", label: "Lembur karyawan", awal: true, nilai: lembur, rincian: `${Math.round((menitLembur / 60) * 100) / 100} jam × Rp${lb.tarif.toLocaleString("id-ID")} (estimasi)` },
    { kode: "transport", label: "Transport dan makan", awal: true, nilai: transport, rincian: `${nTransport} pengajuan disetujui` },
    { kode: "operasional", label: "Operasional studio", awal: false, nilai: opsAda ? operasional : null, rincian: "Listrik, internet, cuci AC, perawatan × hari periode ÷ hari bulan" },
    { kode: "iklan", label: "Iklan live", awal: false, nilai: iklanAda ? iklan : null, rincian: "Biaya iklan dari laporan sesi + input manual" },
  ];
  for (const t of parseItemTambahan(ctx.settings.roas_item_tambahan)) {
    const rows = liveCost.filter((x) => x.jenis === "tambahan" && x.kode === t.kode && cocokBP(x) && (!f.studio || !x.studio_id || x.studio_id === f.studio));
    const ada = rows.some((c) => prorata(c) > 0);
    items.push({ kode: `x_${t.kode}`, label: t.label, awal: t.awal, nilai: ada ? rows.reduce((s, c) => s + prorata(c), 0) : null, rincian: "Diisi manual (prorata hari)" });
  }

  // Bagian 6: total gaji yang hanya berisi satu orang sama dengan gaji orang itu → disembunyikan dari yang tidak berhak.
  if (!canSeeGaji(u, ctx.settings, me) && gajiOrang.size === 1) {
    const it = items.find((x) => x.kode === "gaji")!;
    it.nilai = null;
    it.rincian = "Disembunyikan: hanya satu karyawan di cakupan ini, nominalnya sama dengan gaji orang itu";
    catatan.push("Gaji tidak ditampilkan karena cakupan filter hanya berisi satu karyawan. Perluas filter untuk melihat total gaji.");
  }
  if (nBagiRata) catatan.push(`${nBagiRata} sesi multi-host tanpa porsi jam dan tanpa absen: GMV per host dibagi rata sementara. Isi porsi jam di Jadwal.`);
  const res: RoasResult = { filter: f, gmv, sesi: sessions.length, sesiTerverifikasi: verified, diskon, items, catatan };
  // Bagian 6: nominal gaji per orang dan ROAS per host (gaji bisa dihitung balik) hanya untuk yang berhak.
  if (canSeeGaji(u, ctx.settings, me)) {
    res.gajiPerOrang = [...gajiOrang.values()].sort((a, b) => b.nilai - a.nilai);
    res.perHost = [...perHost.values()].filter((h) => h.gmv || Object.keys(h.biaya).length).sort((a, b) => b.gmv - a.gmv);
  }
  return res;
}

export function defaultRoasFilter(sp: Record<string, string | undefined>): RoasFilter {
  const today = todayWib();
  const ok = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "");
  const to = ok(sp.to) ? sp.to! : today;
  const from = ok(sp.from) ? sp.from! : `${to.slice(0, 7)}-01`;
  return { from: from <= to ? from : to, to, brand: sp.brand ?? "", platform: sp.platform ?? "", studio: sp.studio ?? "", reguler: sp.sesi === "reguler" };
}
