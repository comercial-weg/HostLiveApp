import "server-only";
import { activeLocks, lockKey } from "./data-status";
import { Actor, RuleError, all, find, findOrThrow, insert, insertMany, nowIso, serialize, update, updateWhere, Row, NewRow } from "../db";
import { SessionUser, canSeeBrand, hasRole } from "../rbac";
import { getSettings, parseRange } from "../settings";
import { notify, usersWithRole } from "../notify";
import { formatNomor, loadLookups, workerKind } from "./common";
import { addDays, fmtDate, mondayOf, todayWib, wibParts } from "../time";
import { tahapPeriode, tahapRequest, TAHAP_LABEL, TAHAP_TONE } from "./payment-tahap";
export { tahapPeriode, tahapRequest, TAHAP_LABEL, TAHAP_TONE };
export type { TahapBayar } from "./payment-tahap";
import { adjustmentBrand, adjustmentDate, hasMoneyEffect, jenisLabel, parseAlasan } from "./adjustment";
import { decrypt } from "../crypto";

/**
 * M8 Pembayaran. Semua angka bayar berasal dari payment_items, dan
 * payment_items hanya dibuat dari penugasan yang lolos syarat (aturan 6)
 * atau dari catatan manual M9 yang disetujui. Form Pengajuan, Session Proof,
 * slip, dan rekap per orang membaca tabel yang sama sehingga totalnya selalu sama.
 *
 * Catatan kolom: payment_items belum punya kolom brand/tanggal. Brand dan
 * tanggal item diturunkan lewat `itemMeta` (sesi penugasan → catatan M9 →
 * kolom opsional brand_id/tanggal jika nanti ditambahkan ke skema).
 */

export const PERIOD_FLOW = ["terbuka", "dihitung", "menunggu_konfirmasi", "direview", "diajukan", "disetujui", "dibayar", "ditutup"] as const;
export const RECOMPUTE_OK = new Set(["terbuka", "dihitung", "menunggu_konfirmasi", "direview"]);
export const LOCKED_REQ = new Set(["diajukan", "disetujui_sebagian", "disetujui", "dibayar"]);

export const JENIS_JAM_LABEL: Record<string, string> = {
  reguler: "Reguler",
  lembur_reguler: "Lembur reguler",
  lembur_additional: "Lembur additional",
  ramadan: "Ramadan",
  kampanye: "Kampanye",
  transport: "Transport",
  penyesuaian: "Penyesuaian",
};

export const REQ_JENIS_LABEL: Record<string, string> = {
  fee_freelance: "Fee freelance",
  lembur: "Karyawan (transport & penyesuaian)",
  transport: "Transport kampanye",
  petty_cash: "Petty cash",
};

export type Item = Row<"payment_items"> & { brand_id?: string; tanggal?: string };

/** Peran yang boleh membuka menu Pembayaran (OP tanpa peran pengelola selalu ditolak). */
export const PAYMENT_ROLES = ["super_admin", "manager", "koordinator", "finance", "hr", "signatory", "brand_approval"] as const;

export function canManagePayment(u: SessionUser) {
  return hasRole(u, "super_admin", "koordinator");
}
export function canFinance(u: SessionUser) {
  return hasRole(u, "super_admin", "finance");
}

// ── Konteks ────────────────────────────────────────────────────────────────

export async function loadCtx() {
  const [L, sessions, assignments, logs, reports, rates, campaigns, settings, adjustments, tiers, locks] = await Promise.all([
    loadLookups(),
    all("live_sessions"),
    all("session_assignments"),
    all("attendance_logs"),
    all("live_reports"),
    all("rate_cards"),
    all("campaigns"),
    getSettings(),
    all("adjustments"),
    all("worker_tiers"),
    all("data_locks"),
  ]);
  return {
    locked: activeLocks(locks),
    L,
    sessions,
    session: new Map(sessions.map((s) => [s.id, s])),
    assignments,
    assignment: new Map(assignments.map((a) => [a.id, a])),
    logs,
    reportBySession: new Map(reports.map((r) => [r.session_id, r])),
    rates,
    campaigns,
    campaign: new Map(campaigns.map((c) => [c.id, c])),
    settings,
    adjustments,
    adjustment: new Map(adjustments.map((a) => [a.id, a])),
    additional: parseRange(settings.jam_additional),
    tiers,
  };
}
export type Ctx = Awaited<ReturnType<typeof loadCtx>>;

// ── Syarat bayar (aturan integritas 6) ─────────────────────────────────────

export function eligibilityReasons(a: Row<"session_assignments">, ctx: Ctx): string[] {
  const reasons: string[] = [];
  if (!["hadir", "terlambat"].includes(a.status)) reasons.push(`status penugasan ${a.status.replace(/_/g, " ")}`);
  const pulang = ctx.logs.find((l) => l.assignment_id === a.id && l.jenis === "pulang" && l.aktif && !l.deleted_at);
  if (!pulang) reasons.push("belum absen pulang");
  else if (pulang.status === "ditolak") reasons.push("absen pulang ditolak");
  if (!a.terverifikasi) reasons.push("absensi belum diverifikasi Koordinator");
  const rep = ctx.reportBySession.get(a.session_id);
  if (!rep || rep.status !== "diverifikasi") reasons.push(`laporan sesi ${rep ? rep.status.replace(/_/g, " ") : "belum diisi"}`);
  if (!reasons.length && !a.durasi_bayar_menit) reasons.push("durasi bayar belum dihitung");
  // Spesifikasi F2/D1: bila diaktifkan, hanya sesi yang datanya final (minggu dikunci) yang dibayar.
  const s = ctx.session.get(a.session_id);
  if (ctx.settings.bayar_wajib_final === "ya" && s && !ctx.locked.has(lockKey(s.brand_id, s.tanggal))) reasons.push("data sesi belum final (minggu belum dikunci di Status data)");
  return reasons;
}

// ── Mesin tarif ────────────────────────────────────────────────────────────

/**
 * Tier fee host freelance yang berlaku pada tanggal tertentu (revisi #19):
 * baris worker_tiers dengan berlaku_mulai terbaru yang ≤ tanggal. "" = tanpa tier.
 */
export function tierAt(tiers: Row<"worker_tiers">[], userId: string, date: string): string {
  const t = tiers
    .filter((x) => x.user_id === userId && x.berlaku_mulai <= date && !x.deleted_at)
    .sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai) || String(b.created_at).localeCompare(String(a.created_at)))[0];
  return t?.tier ?? "";
}

export function pickRate(
  ctx: Pick<Ctx, "rates">,
  q: { peran: string; status_kerja: string; brand_id: string; jenis_jam: string; date: string; tier?: string },
): Row<"rate_cards"> | undefined {
  const cands = ctx.rates.filter(
    (r) =>
      r.peran === q.peran &&
      r.status_kerja === q.status_kerja &&
      r.jenis_jam === q.jenis_jam &&
      (!r.brand_id || r.brand_id === q.brand_id) &&
      (!r.tier || r.tier === q.tier) &&
      r.berlaku_mulai <= q.date &&
      (!r.berlaku_sampai || q.date <= r.berlaku_sampai),
  );
  // Tarif bertier mengalahkan tarif "semua tier", lalu tarif khusus brand, lalu yang terbaru.
  return cands.sort((a, b) => Number(!!b.tier) - Number(!!a.tier) || Number(!!b.brand_id) - Number(!!a.brand_id) || b.berlaku_mulai.localeCompare(a.berlaku_mulai))[0];
}

function inWindow(minuteOfDay: number, [a, b]: [number, number]) {
  return a <= b ? minuteOfDay >= a && minuteOfDay < b : minuteOfDay >= a || minuteOfDay < b;
}

/** Menit terjadwal sesi yang jatuh di jendela jam additional vs di luar. */
export function splitSchedule(s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at">, win: [number, number]) {
  const start = new Date(s.mulai_at).getTime();
  const end = new Date(s.selesai_at).getTime();
  let additional = 0;
  let other = 0;
  for (let t = start; t < end; t += 60_000) {
    const p = wibParts(new Date(t));
    if (inWindow(p.hour * 60 + p.minute, win)) additional++;
    else other++;
  }
  return { additional, other, total: additional + other };
}

export type Line = { jenis_jam: string; menit: number; rate?: Row<"rate_cards">; missing?: string };

/**
 * Baris tarif untuk satu penugasan. Menit dibayar dibagi proporsional ke
 * segmen jam (reguler/kampanye/ramadan vs additional).
 * Freelance: menit additional memakai tarif lembur_additional freelance jika ada.
 * In-house: hanya menghasilkan baris lembur_additional; menit reguler dihitung
 * untuk lembur mingguan.
 */
export function linesForAssignment(a: Row<"session_assignments">, ctx: Ctx): { lines: Line[]; regularMinutes: number; brand_id: string; date: string; kind: ReturnType<typeof workerKind> } {
  const s = ctx.session.get(a.session_id)!;
  const kind = workerKind(a.user_id, ctx.L, a.peran);
  const seg = splitSchedule(s, ctx.additional);
  // Spesifikasi T7: freelance dibayar sesuai jadwal walaupun live lebih singkat (kelayakan
  // hadir + absen valid + laporan diverifikasi tetap dicek di eligibilityReasons).
  // T9: live lebih lama dari jadwal tidak menambah bayaran sebelum jadwalnya ditambah Koordinator.
  const paid = kind.status_kerja === "freelance" ? seg.total : Math.min(a.durasi_bayar_menit ?? 0, seg.total);
  const addPaid = seg.total ? Math.round((paid * seg.additional) / seg.total) : 0;
  const basePaid = paid - addPaid;
  const tier = kind.jenis === "host" && kind.status_kerja === "freelance" ? tierAt(ctx.tiers, a.user_id, s.tanggal) : "";
  const q = { peran: kind.jenis, status_kerja: kind.status_kerja, brand_id: s.brand_id, date: s.tanggal, tier };
  const lines: Line[] = [];
  const rate = (jenis_jam: string) => pickRate(ctx, { ...q, jenis_jam });

  if (kind.status_kerja === "inhouse") {
    // Spesifikasi B2: lembur karyawan diajukan dan dibayar lewat Talenta, bukan Host Live.
    // Estimasinya (untuk ROAS dan pengingat) ada di domain/lembur.ts.
    return { lines, regularMinutes: basePaid, brand_id: s.brand_id, date: s.tanggal, kind };
  }

  let baseJenis = "reguler";
  const camp = s.campaign_id ? ctx.campaign.get(s.campaign_id) : undefined;
  if (camp) {
    if (camp.jenis === "ramadan" && rate("ramadan")) baseJenis = "ramadan";
    else if (rate("kampanye")) baseJenis = "kampanye";
  }
  const addRate = rate("lembur_additional");
  const baseMin = addRate ? basePaid : paid;
  if (baseMin > 0) {
    const r = rate(baseJenis);
    lines.push({ jenis_jam: baseJenis, menit: baseMin, rate: r, missing: r ? undefined : `tarif ${baseJenis} ${kind.jenis} freelance` });
  }
  if (addRate && addPaid > 0) lines.push({ jenis_jam: "lembur_additional", menit: addPaid, rate: addRate });
  return { lines, regularMinutes: 0, brand_id: s.brand_id, date: s.tanggal, kind };
}

const jam = (menit: number) => Math.round((menit / 60) * 100) / 100;

/** Spesifikasi T8: live freelance lebih singkat > 10 menit dari jadwal → catatan khusus Koordinator. */
export const BATAS_SINGKAT_MENIT = 10;
export function selisihSingkat(a: Row<"session_assignments">, ctx: Pick<Ctx, "session">): number {
  const s = ctx.session.get(a.session_id);
  if (!s) return 0;
  const jadwal = Math.round((new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 60_000);
  return Math.max(0, jadwal - (a.durasi_bayar_menit ?? 0));
}
export function catatanSingkat(a: Row<"session_assignments">, ctx: Ctx): string {
  const kurang = selisihSingkat(a, ctx);
  if (kurang <= BATAS_SINGKAT_MENIT) return "";
  const alasan = ctx.logs
    .filter((l) => l.assignment_id === a.id && l.aktif && l.alasan_manual)
    .map((l) => l.alasan_manual)
    .join("; ");
  return `⚠ Live ${kurang} menit lebih singkat dari jadwal; tetap dibayar sesuai jadwal.${alasan ? ` Alasan: ${alasan}` : " Alasan dari host belum ada."}`;
}

// ── Meta item ──────────────────────────────────────────────────────────────

export function itemMeta(item: Item, ctx: Ctx, period?: Row<"payment_periods">): { brand_id: string; tanggal: string } {
  if (item.brand_id || item.tanggal) {
    return { brand_id: item.brand_id ?? "", tanggal: item.tanggal ?? period?.tgl_mulai ?? "" };
  }
  const asg = item.assignment_id ? ctx.assignment.get(item.assignment_id) : undefined;
  const s = asg ? ctx.session.get(asg.session_id) : undefined;
  if (s) return { brand_id: s.brand_id, tanggal: s.tanggal };
  const adj = item.adjustment_id ? ctx.adjustment.get(item.adjustment_id) : undefined;
  if (adj) {
    const { data } = parseAlasan(adj.alasan);
    const aAsg = adj.assignment_id ? ctx.assignment.get(adj.assignment_id) : undefined;
    const aS = aAsg ? ctx.session.get(aAsg.session_id) : undefined;
    return {
      brand_id: data.brand_id || aS?.brand_id || ctx.L.brandsOf(item.user_id)[0] || "",
      tanggal: data.tanggal || aS?.tanggal || wibParts(adj.created_at).date,
    };
  }
  // Transport / lembur mingguan: tanggal & brand disimpan di keterangan "⟨brand|tanggal⟩".
  const m = /⟨([^|⟩]*)\|([^⟩]*)⟩/.exec(item.keterangan);
  if (m) return { brand_id: m[1], tanggal: m[2] };
  return { brand_id: ctx.L.brandsOf(item.user_id)[0] ?? "", tanggal: period?.tgl_mulai ?? "" };
}

export function cleanKeterangan(k: string) {
  return (k || "").replace(/\s*⟨[^⟩]*⟩/, "");
}

export function requestJenisOf(item: Item, ctx: Ctx): "fee_freelance" | "lembur" | "transport" {
  if (item.jenis_jam === "transport") return "transport";
  return workerKind(item.user_id, ctx.L).status_kerja === "inhouse" ? "lembur" : "fee_freelance";
}

// ── Periode ────────────────────────────────────────────────────────────────

export async function createPeriod(u: SessionUser, input: { jenis: string; tgl_mulai: string; tgl_selesai?: string }, actor: Actor) {
  if (!canManagePayment(u)) throw new RuleError("Hanya Koordinator atau Super Admin yang membuat periode");
  let { tgl_mulai, tgl_selesai } = input;
  if (input.jenis === "mingguan_freelance") {
    tgl_mulai = mondayOf(tgl_mulai);
    tgl_selesai = addDays(tgl_mulai, 6);
  } else if (input.jenis === "bulanan_lembur") {
    if (!tgl_selesai) throw new RuleError("Isi tanggal selesai periode lembur");
  } else throw new RuleError("Jenis periode tidak dikenal");
  if (tgl_selesai! < tgl_mulai) throw new RuleError("Tanggal selesai sebelum tanggal mulai");
  const dup = (await all("payment_periods", { fresh: true })).find(
    (p) => p.jenis === input.jenis && p.tgl_mulai <= tgl_selesai! && tgl_mulai <= p.tgl_selesai,
  );
  if (dup) throw new RuleError(`Sudah ada periode ${dup.jenis} ${fmtDate(dup.tgl_mulai)}–${fmtDate(dup.tgl_selesai)} yang beririsan`);
  return insert(
    "payment_periods",
    { jenis: input.jenis, tgl_mulai, tgl_selesai: tgl_selesai!, cutoff_at: new Date(`${addDays(tgl_selesai!, 1)}T12:00:00+07:00`).toISOString(), status: "terbuka" },
    actor,
  );
}

export type PeriodIssue = { assignment_id: string; user_id: string; session_id: string; reasons: string[] };

function periodScope(p: Row<"payment_periods">) {
  return p.jenis === "bulanan_lembur" ? "inhouse" : "freelance";
}

/** Penugasan di rentang periode beserta status kelayakan bayar. */
export function periodAssignments(p: Row<"payment_periods">, ctx: Ctx) {
  const scope = periodScope(p);
  return ctx.assignments
    .filter((a) => {
      const s = ctx.session.get(a.session_id);
      if (!s || s.tanggal < p.tgl_mulai || s.tanggal > p.tgl_selesai) return false;
      if (["batal", "diganti"].includes(a.status)) return false;
      return workerKind(a.user_id, ctx.L, a.peran).status_kerja === scope;
    })
    .map((a) => ({ a, reasons: eligibilityReasons(a, ctx) }));
}

export async function computePeriod(u: SessionUser, periodId: string, actor: Actor) {
  if (!canManagePayment(u)) throw new RuleError("Hanya Koordinator atau Super Admin yang menghitung pembayaran");
  return serialize("payment", async () => {
    const p = await findOrThrow("payment_periods", periodId);
    if (!RECOMPUTE_OK.has(p.status)) throw new RuleError(`Periode berstatus ${p.status}; tidak bisa dihitung ulang`);
    const [items0, requests, periods] = await Promise.all([all("payment_items", { fresh: true }), all("payment_requests", { fresh: true }), all("payment_periods", { fresh: true })]);
    const ctx = await loadCtx();
    const lockedReq = new Set(requests.filter((r) => LOCKED_REQ.has(r.status)).map((r) => r.id));

    // 1. Item lama periode ini yang belum diajukan → batal (hapus lunak).
    const stale = items0.filter((i) => i.period_id === p.id && !i.batal && !(i.request_id && lockedReq.has(i.request_id)));
    if (stale.length) await updateWhere("payment_items", stale.map((i) => i.id), () => ({ batal: true }), actor, "batal (hitung ulang)");
    const staleIds = new Set(stale.map((i) => i.id));
    const live = items0.filter((i) => !i.batal && !staleIds.has(i.id)) as Item[];
    // Konfirmasi/keberatan host pada item lama tetap berlaku untuk item yang dihitung ulang.
    const konfirmasiLama = new Map(stale.filter((i) => i.assignment_id && i.status_konfirmasi_host && i.status_konfirmasi_host !== "menunggu").map((i) => [`${i.assignment_id}|${i.jenis_jam}`, i.status_konfirmasi_host]));

    // 2. Kunci anti bayar dobel (aturan 1) dari item yang masih berlaku di semua periode.
    const taken = new Set<string>();
    for (const i of live) {
      if (i.assignment_id) taken.add(`a|${i.assignment_id}|${i.jenis_jam}`);
      if (i.adjustment_id) taken.add(`adj|${i.adjustment_id}`);
      if (i.jenis_jam === "transport" || i.jenis_jam === "lembur_reguler") {
        const m = itemMeta(i, ctx, p);
        taken.add(`${i.jenis_jam}|${i.user_id}|${i.jenis_jam === "transport" ? m.tanggal : mondayOf(m.tanggal)}`);
      }
    }

    const scope = periodScope(p);
    // Spesifikasi FN6: koreksi yang tanggalnya jatuh di periode yang sudah diajukan/dibayar
    // masuk ke periode berikutnya yang masih terbuka (yang paling awal), bukan hilang.
    const samaJenis = periods.filter((x) => x.jenis === p.jenis);
    const carriedHere = (date: string) => {
      if (date >= p.tgl_mulai) return false;
      const asal = samaJenis.find((x) => date >= x.tgl_mulai && date <= x.tgl_selesai);
      if (!asal || RECOMPUTE_OK.has(asal.status)) return false;
      const tujuan = samaJenis.filter((x) => x.tgl_mulai > date && RECOMPUTE_OK.has(x.status)).sort((a, b) => a.tgl_mulai.localeCompare(b.tgl_mulai))[0];
      return tujuan?.id === p.id;
    };
    /** Catatan yang dipilihkan ke periode yang sudah terkunci → periode terbuka berikutnya (jenis sama). */
    const carriedFrom = (pinP: Row<"payment_periods">) => {
      if (RECOMPUTE_OK.has(pinP.status) || pinP.jenis !== p.jenis) return false;
      const tujuan = samaJenis.filter((x) => x.tgl_mulai > pinP.tgl_mulai && RECOMPUTE_OK.has(x.status)).sort((a, b) => a.tgl_mulai.localeCompare(b.tgl_mulai))[0];
      return tujuan?.id === p.id;
    };
    const newItems: (NewRow<"payment_items"> & { brand_id?: string; tanggal?: string })[] = [];
    const skipped: string[] = [];
    const missing = new Set<string>();
    const freelanceConfirm = scope === "freelance" ? "menunggu" : "";
    const eligible = periodAssignments(p, ctx).filter((x) => !x.reasons.length).map((x) => x.a);

    // 3. Fee per penugasan (freelance) dan lembur additional (in-house).
    const weekly = new Map<string, { menit: number; brands: Map<string, number>; kind: ReturnType<typeof workerKind> }>();
    for (const a of eligible) {
      const { lines, regularMinutes, brand_id, date, kind } = linesForAssignment(a, ctx);
      for (const ln of lines) {
        const key = `a|${a.id}|${ln.jenis_jam}`;
        if (taken.has(key)) {
          skipped.push(`${ctx.L.userName(a.user_id)} ${fmtDate(date)} (${ln.jenis_jam}) sudah dibayar di periode lain`);
          continue;
        }
        if (!ln.rate) {
          missing.add(ln.missing ?? ln.jenis_jam);
          continue;
        }
        taken.add(key);
        const j = jam(ln.menit);
        newItems.push({
          period_id: p.id, user_id: a.user_id, assignment_id: a.id, rate_id: ln.rate.id, jenis_jam: ln.jenis_jam,
          jam_atau_hari: j, tarif: ln.rate.nilai ?? 0, nominal: Math.round((ln.menit / 60) * (ln.rate.nilai ?? 0)),
          keterangan: ln === lines[0] ? catatanSingkat(a, ctx) : "", status_konfirmasi_host: (freelanceConfirm && konfirmasiLama.get(`${a.id}|${ln.jenis_jam}`)) || freelanceConfirm, batal: false, request_id: "", adjustment_id: "",
          brand_id, tanggal: date,
        });
      }
      if (kind.status_kerja === "inhouse") {
        const wk = `${a.user_id}|${mondayOf(date)}`;
        const w = weekly.get(wk) ?? { menit: 0, brands: new Map(), kind };
        w.menit += regularMinutes;
        w.brands.set(brand_id, (w.brands.get(brand_id) ?? 0) + regularMinutes);
        weekly.set(wk, w);
      }
    }

    // 4. Lembur reguler in-house tidak lagi dihitung di sini (Spesifikasi B2: lewat Talenta).
    void weekly;

    // 5. Transport hari kampanye: satu kali per orang per hari.
    // Spesifikasi B6: bawaan mati; transport karyawan lewat pengajuan Payday/Twindate.
    const transportCamps = ctx.settings.transport_otomatis_kampanye === "ya" ? ctx.campaigns.filter((c) => c.transport_aktif) : [];
    if (transportCamps.length) {
      const days = new Map<string, { a: Row<"session_assignments">; date: string; brand: string; start: string }>();
      for (const a of eligible) {
        const s = ctx.session.get(a.session_id)!;
        if (!transportCamps.some((c) => c.tgl_mulai <= s.tanggal && s.tanggal <= c.tgl_selesai)) continue;
        const k = `${a.user_id}|${s.tanggal}`;
        const cur = days.get(k);
        if (!cur || s.mulai_at < cur.start) days.set(k, { a, date: s.tanggal, brand: s.brand_id, start: s.mulai_at });
      }
      for (const [k, d] of days) {
        const [userId] = k.split("|");
        const key = `transport|${userId}|${d.date}`;
        if (taken.has(key)) continue;
        const kind = workerKind(userId, ctx.L, d.a.peran);
        const rate = pickRate(ctx, { peran: kind.jenis, status_kerja: kind.status_kerja, brand_id: d.brand, jenis_jam: "transport", date: d.date });
        if (!rate) {
          missing.add(`tarif transport ${kind.jenis} ${kind.status_kerja}`);
          continue;
        }
        taken.add(key);
        newItems.push({
          period_id: p.id, user_id: userId, assignment_id: "", rate_id: rate.id, jenis_jam: "transport",
          jam_atau_hari: 1, tarif: rate.nilai ?? 0, nominal: rate.nilai ?? 0,
          keterangan: `Transport kampanye ${fmtDate(d.date)} ⟨${d.brand}|${d.date}⟩`,
          status_konfirmasi_host: freelanceConfirm, batal: false, request_id: "", adjustment_id: "", brand_id: d.brand, tanggal: d.date,
        });
      }
    }

    // 6. Catatan manual M9 yang disetujui.
    for (const adj of ctx.adjustments) {
      if (adj.status !== "disetujui" || !hasMoneyEffect(adj)) continue;
      if (taken.has(`adj|${adj.id}`)) continue;
      if (workerKind(adj.user_id, ctx.L).status_kerja !== scope) continue;
      const date = await adjustmentDate(adj);
      // Periode pilihan hanya mengikat selama periode itu masih bisa dihitung; bila sudah diajukan/dibayar,
      // catatan ikut aturan tanggal + pindah ke periode terbuka berikutnya (FN6) supaya tidak hilang.
      const pinP = adj.period_id ? periods.find((x) => x.id === adj.period_id) : undefined;
      const pin = pinP && RECOMPUTE_OK.has(pinP.status) ? pinP.id : "";
      if (pin ? pin !== p.id : !(date >= p.tgl_mulai && date <= p.tgl_selesai) && !carriedHere(date) && !(pinP && pinP.id !== p.id && carriedFrom(pinP))) continue;
      const brand = await adjustmentBrand(adj, ctx.L);
      const asg = adj.assignment_id ? ctx.assignment.get(adj.assignment_id) : undefined;
      const kind = workerKind(adj.user_id, ctx.L, asg?.peran);
      let tarif = 0;
      let rateId = "";
      let nominal = adj.nilai_rupiah ?? 0;
      const j = adj.nilai_jam ?? 0;
      let jenisJam = "penyesuaian";
      if (adj.jenis === "transport_payday") {
        // Satu transport per orang per hari: transport otomatis kampanye didahulukan.
        const key = `transport|${adj.user_id}|${date}`;
        // Pembatalan (membatalkan_id) selalu dihitung: ia justru mengurangi transport yang sudah dibayar.
        if (!adj.membatalkan_id && taken.has(key)) {
          skipped.push(`${adj.nomor}: transport ${fmtDate(date)} sudah dihitung`);
          taken.add(`adj|${adj.id}`);
          continue;
        }
        taken.add(key);
        jenisJam = "transport";
      } else if (adj.jenis === "lembur_payday") {
        const tier = kind.jenis === "host" && kind.status_kerja === "freelance" ? tierAt(ctx.tiers, adj.user_id, date) : "";
        const rate = ["lembur_additional", "lembur_reguler", "reguler"].map((jj) => pickRate(ctx, { peran: kind.jenis, status_kerja: kind.status_kerja, brand_id: brand, jenis_jam: jj, date, tier })).find(Boolean);
        if (!rate) {
          missing.add(`tarif lembur ${kind.jenis} ${kind.status_kerja} untuk ${adj.nomor}`);
          continue;
        }
        tarif = rate.nilai ?? 0;
        rateId = rate.id;
        nominal = Math.round(j * tarif);
        jenisJam = rate.jenis_jam === "reguler" ? "penyesuaian" : rate.jenis_jam;
      } else if (adj.jenis === "tarif_khusus") {
        tarif = j ? Math.round(nominal / j) : 0;
      } else if (j) {
        const base = kind.status_kerja === "inhouse" ? ["reguler", "lembur_reguler"] : ["reguler"];
        const tier = kind.jenis === "host" && kind.status_kerja === "freelance" ? tierAt(ctx.tiers, adj.user_id, date) : "";
        const rate = base.map((jj) => pickRate(ctx, { peran: kind.jenis, status_kerja: kind.status_kerja, brand_id: brand, jenis_jam: jj, date, tier })).find(Boolean);
        if (!rate) {
          missing.add(`tarif reguler ${kind.jenis} ${kind.status_kerja} untuk ${adj.nomor}`);
          continue;
        }
        tarif = rate.nilai ?? 0;
        rateId = rate.id;
        nominal += Math.round(j * tarif);
      }
      taken.add(`adj|${adj.id}`);
      newItems.push({
        period_id: p.id, user_id: adj.user_id, assignment_id: "", rate_id: rateId, jenis_jam: jenisJam,
        jam_atau_hari: jenisJam === "transport" ? 1 : j, tarif: jenisJam === "transport" ? nominal : tarif, nominal, adjustment_id: adj.id,
        keterangan: `${adj.nomor} · ${jenisLabel(adj.jenis)}`,
        status_konfirmasi_host: "", batal: false, request_id: "", brand_id: brand, tanggal: date,
      });
    }

    await insertMany("payment_items", newItems as NewRow<"payment_items">[], actor);
    if (p.status === "terbuka") await update("payment_periods", p.id, { status: "dihitung" }, actor, "hitung");
    return { created: newItems.length, cancelled: stale.length, skipped, missing: [...missing] };
  });
}

export async function periodItems(periodId: string): Promise<Item[]> {
  return (await all("payment_items")).filter((i) => i.period_id === periodId && !i.batal) as Item[];
}

/** Langkah status periode oleh Koordinator. */
export async function advancePeriod(u: SessionUser, periodId: string, to: "menunggu_konfirmasi" | "direview" | "ditutup", actor: Actor) {
  const p = await findOrThrow("payment_periods", periodId);
  if (to === "menunggu_konfirmasi") {
    if (!canManagePayment(u)) throw new RuleError("Tidak punya hak");
    if (p.status !== "dihitung") throw new RuleError("Periode harus berstatus dihitung");
    await update("payment_periods", p.id, { status: to }, actor, "kirim konfirmasi");
    const items = await periodItems(p.id);
    const users = [...new Set(items.map((i) => i.user_id))];
    await notify(users, "fee_dihitung", { periode: `${fmtDate(p.tgl_mulai)}–${fmtDate(p.tgl_selesai)}` }, { link: "/saya/fee" });
    return;
  }
  if (to === "direview") {
    if (!canManagePayment(u)) throw new RuleError("Tidak punya hak");
    if (!["dihitung", "menunggu_konfirmasi"].includes(p.status)) throw new RuleError("Periode harus berstatus dihitung atau menunggu konfirmasi");
    await update("payment_periods", p.id, { status: to }, actor, "review");
    return;
  }
  if (to === "ditutup") {
    if (!canFinance(u)) throw new RuleError("Hanya Finance atau Super Admin yang menutup periode");
    if (p.status !== "dibayar") throw new RuleError("Periode harus berstatus dibayar");
    await update("payment_periods", p.id, { status: to }, actor, "tutup");
  }
}

/** Host mengonfirmasi item miliknya. */
export async function confirmItems(u: SessionUser, itemIds: string[], actor: Actor) {
  const items = (await all("payment_items", { fresh: true })).filter((i) => itemIds.includes(i.id));
  if (items.some((i) => i.user_id !== u.id)) throw new RuleError("Hanya bisa mengonfirmasi milik sendiri");
  await updateWhere("payment_items", items.map((i) => i.id), (cur) => (cur.batal || cur.request_id ? null : { status_konfirmasi_host: "dikonfirmasi" }), actor, "konfirmasi host");
}

export async function markObjected(itemIds: string[], actor: Actor) {
  if (itemIds.length) await updateWhere("payment_items", itemIds, (cur) => (cur.request_id ? null : { status_konfirmasi_host: "keberatan" }), actor, "keberatan host");
}

// ── Pengajuan & approval ───────────────────────────────────────────────────

export async function signatoryChain(jenisDokumen: string, brandId: string) {
  const rows = (await all("signatories")).filter((s) => s.aktif !== false && s.jenis_dokumen === jenisDokumen);
  const brandRows = rows.filter((s) => s.brand_id && s.brand_id === brandId);
  const chain = brandRows.length ? brandRows : rows.filter((s) => !s.brand_id);
  return chain.sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0));
}

/** Pengajuan terbaru per (brand, jenis) dalam periode; revisi lama yang ditolak tidak dihitung. */
export function latestRequests(requests: Row<"payment_requests">[], periodId: string) {
  const map = new Map<string, Row<"payment_requests">>();
  for (const r of requests.filter((x) => x.period_id === periodId)) {
    const k = `${r.brand_id}|${r.jenis}`;
    const cur = map.get(k);
    if (!cur || (r.revisi ?? 0) > (cur.revisi ?? 0)) map.set(k, r);
  }
  return [...map.values()];
}

export async function submitPeriod(u: SessionUser, periodId: string, actor: Actor) {
  if (!canManagePayment(u)) throw new RuleError("Hanya Koordinator atau Super Admin yang mengajukan pembayaran");
  return serialize("payment", async () => {
    const p = await findOrThrow("payment_periods", periodId);
    if (!["dihitung", "menunggu_konfirmasi", "direview"].includes(p.status)) throw new RuleError(`Periode berstatus ${p.status}; tidak bisa diajukan`);
    const [itemsAll, requests, settings] = await Promise.all([all("payment_items", { fresh: true }), all("payment_requests", { fresh: true }), getSettings()]);
    const ctx = await loadCtx();
    const reqById = new Map(requests.map((r) => [r.id, r]));
    const items = (itemsAll as Item[]).filter(
      (i) => i.period_id === p.id && !i.batal && (!i.request_id || !LOCKED_REQ.has(reqById.get(i.request_id)?.status ?? "")),
    );
    if (!items.length) throw new RuleError("Tidak ada item untuk diajukan");
    // Keberatan host yang masih terbuka untuk orang di periode ini menahan pengajuan (tidak bergantung pada
    // tanda di item, yang bisa hilang saat dihitung ulang).
    const orang = new Set(items.map((i) => i.user_id));
    const open = ctx.adjustments.filter((a) => a.jenis === "keberatan" && a.status === "diajukan" && orang.has(a.user_id));
    if (open.length) throw new RuleError(`Masih ada ${open.length} keberatan host yang belum diputuskan (${open.map((a) => a.nomor).join(", ")})`);
    const groups = new Map<string, Item[]>();
    for (const i of items) {
      const k = `${itemMeta(i, ctx, p).brand_id}|${requestJenisOf(i, ctx)}`;
      groups.set(k, [...(groups.get(k) ?? []), i]);
    }
    const latest = latestRequests(requests, p.id);
    const existingNomor = requests.map((r) => r.nomor_dokumen);
    const created: Row<"payment_requests">[] = [];
    // Validasi semua kelompok dulu supaya pengajuan tidak berhenti di tengah (sebagian sudah diajukan).
    const rencana: { brandId: string; jenis: string; list: Item[]; chain: Awaited<ReturnType<typeof signatoryChain>>; approvers: Awaited<ReturnType<typeof signatoryChain>>; prev?: Row<"payment_requests"> }[] = [];
    for (const [k, list] of groups) {
      const [brandId, jenis] = k.split("|");
      const chain = await signatoryChain("form_pembayaran", brandId);
      const approvers = chain.filter((s) => s.peran_ttd !== "diajukan");
      if (!approvers.length) throw new RuleError(`Penandatangan Form Pembayaran untuk ${ctx.L.brandName(brandId)} belum diatur di Data Master`);
      const last = latest.find((r) => r.brand_id === brandId && r.jenis === jenis);
      if (last && (last.status === "diajukan" || last.status === "disetujui_sebagian")) throw new RuleError(`Pengajuan ${last.nomor_dokumen} masih menunggu persetujuan`);
      // Pengajuan sebelumnya sudah disetujui/dibayar → item baru diajukan sebagai pengajuan susulan (nomor baru).
      const prev = last && !LOCKED_REQ.has(last.status) ? last : undefined;
      rencana.push({ brandId, jenis, list, chain, approvers, prev });
    }
    for (const { brandId, jenis, list, chain, approvers, prev } of rencana) {
      const nomor = prev?.nomor_dokumen ?? formatNomor(settings.format_nomor_pembayaran, existingNomor, { brand: ctx.L.brandName(brandId), date: todayWib() });
      existingNomor.push(nomor);
      const total = list.reduce((a, i) => a + (i.nominal ?? 0), 0);
      const req = await insert(
        "payment_requests",
        { period_id: p.id, brand_id: brandId, jenis, nomor_dokumen: nomor, revisi: prev ? (prev.revisi ?? 0) + 1 : 0, total, status: "diajukan", diajukan_oleh: u.id, diajukan_at: nowIso(), catatan_tolak: "" },
        actor,
      );
      const submitter = ctx.L.user.get(u.id);
      const diajukanSig = chain.find((s) => s.peran_ttd === "diajukan");
      await insertMany(
        "payment_approvals",
        [
          {
            request_id: req.id, urutan: 0, signatory_id: diajukanSig?.id ?? "", user_id: u.id,
            nama_snapshot: diajukanSig?.nama || submitter?.nama_lengkap || "", jabatan_snapshot: diajukanSig?.jabatan ?? "",
            peran_ttd: "diajukan", keputusan: "setuju", catatan: "", waktu: nowIso(),
          },
          ...approvers.map((s, idx) => ({
            request_id: req.id, urutan: idx + 1, signatory_id: s.id, user_id: s.user_id, nama_snapshot: s.nama,
            jabatan_snapshot: s.jabatan, peran_ttd: s.peran_ttd, keputusan: "", catatan: "", waktu: "",
          })),
        ],
        actor,
      );
      await updateWhere("payment_items", list.map((i) => i.id), () => ({ request_id: req.id }), actor, "ajukan");
      if (approvers[0].user_id) await notify([approvers[0].user_id], "approval_menunggu", { dokumen: `Form Pembayaran ${nomor}` }, { link: `/pembayaran/${p.id}` });
      created.push(req);
    }
    await update("payment_periods", p.id, { status: "diajukan" }, actor, "ajukan");
    return created;
  });
}

export async function approvalsOf(requestId: string) {
  return (await all("payment_approvals")).filter((a) => a.request_id === requestId).sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0));
}

export function nextPending(approvals: Row<"payment_approvals">[]) {
  return approvals.find((a) => !a.keputusan);
}

/** Id pengajuan yang mencantumkan user ini sebagai penandatangan (boleh dilihat walau di luar brand-nya). */
export function approverRequestIds(u: SessionUser, approvals: Row<"payment_approvals">[]): Set<string> {
  return new Set(approvals.filter((a) => a.user_id === u.id).map((a) => a.request_id));
}

export function canActOn(u: SessionUser, ap: Row<"payment_approvals">) {
  return ap.user_id === u.id || hasRole(u, "super_admin");
}

/**
 * Spesifikasi bagian 4 (hak akses): HR mengelola data host dan kontrak, tetapi tidak menyetujui
 * pembayaran. Akun yang juga punya peran penyetuju (Finance, Manager, penandatangan, dst.) tetap boleh.
 */
export function hrOnly(u: SessionUser) {
  return hasRole(u, "hr") && !hasRole(u, "super_admin", "finance", "manager", "signatory", "brand_approval", "koordinator");
}

/** FN3: pengaju tidak bisa menyetujui pengajuannya sendiri (juga bila tercatat sebagai penandatangan). */
export function selfApproval(u: SessionUser, req: Pick<Row<"payment_requests">, "diajukan_oleh">, ap?: Pick<Row<"payment_approvals">, "user_id">) {
  return Boolean(req.diajukan_oleh) && (req.diajukan_oleh === u.id || ap?.user_id === req.diajukan_oleh);
}

/** FN3: Finance mengembalikan pengajuan ke koordinator dengan catatan (sebelum dibayar). */
export async function returnRequest(u: SessionUser, requestId: string, catatan: string, actor: Actor) {
  if (!canFinance(u)) throw new RuleError("Hanya Finance yang bisa mengembalikan pengajuan");
  if (!catatan.trim()) throw new RuleError("Isi catatan perbaikan untuk koordinator");
  return serialize("payment", async () => {
    const req = await findOrThrow("payment_requests", requestId, { fresh: true });
    if (!["diajukan", "disetujui_sebagian", "disetujui"].includes(req.status)) throw new RuleError(`Pengajuan berstatus ${req.status.replace(/_/g, " ")}; tidak bisa dikembalikan`);
    const p = await findOrThrow("payment_periods", req.period_id);
    await update("payment_requests", req.id, { status: "ditolak", catatan_tolak: `Dikembalikan Finance: ${catatan.trim()}` }, actor, "kembalikan");
    await update("payment_periods", p.id, { status: "direview" }, actor, "dikembalikan finance");
    await notify([req.diajukan_oleh], "pembayaran_dikembalikan", { dokumen: `form ${req.nomor_dokumen}`, catatan: catatan.trim() }, { link: `/pembayaran/${p.id}` });
  });
}

export async function decideRequest(u: SessionUser, requestId: string, keputusan: "setuju" | "tolak", catatan: string, actor: Actor) {
  return serialize("payment", async () => {
    const req = await findOrThrow("payment_requests", requestId, { fresh: true });
    if (!["diajukan", "disetujui_sebagian"].includes(req.status)) throw new RuleError(`Pengajuan berstatus ${req.status}`);
    const aps = (await all("payment_approvals", { fresh: true })).filter((a) => a.request_id === requestId).sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0));
    const ap = nextPending(aps);
    if (!ap) throw new RuleError("Tidak ada persetujuan yang menunggu");
    if (!canActOn(u, ap)) throw new RuleError("Belum giliran Anda menyetujui pengajuan ini");
    if (keputusan === "setuju" && selfApproval(u, req, ap)) throw new RuleError("Pengaju tidak bisa menyetujui pengajuannya sendiri. Minta penyetuju lain atau Super Admin lain.");
    if (keputusan === "setuju" && hrOnly(u)) throw new RuleError("HR tidak menyetujui pembayaran.");
    if (keputusan === "tolak" && !catatan.trim()) throw new RuleError("Isi alasan penolakan");
    // Aturan 9: salin nama dan jabatan saat menyetujui.
    const sig = ap.signatory_id ? await find("signatories", ap.signatory_id) : undefined;
    const actingFor = ap.user_id && ap.user_id !== u.id ? ` (dicatat oleh ${u.nama})` : "";
    await update(
      "payment_approvals",
      ap.id,
      { keputusan, jalur: "sistem", catatan: catatan.trim() + actingFor, waktu: nowIso(), nama_snapshot: sig?.nama || ap.nama_snapshot, jabatan_snapshot: sig?.jabatan || ap.jabatan_snapshot },
      actor,
      keputusan,
    );
    const p = await findOrThrow("payment_periods", req.period_id);
    if (keputusan === "tolak") {
      await update("payment_requests", req.id, { status: "ditolak", catatan_tolak: catatan.trim() }, actor, "tolak");
      await update("payment_periods", p.id, { status: "direview" }, actor, "kembali ke review");
      await notify([req.diajukan_oleh], "approval_menunggu", { dokumen: `Form ${req.nomor_dokumen} DITOLAK: ${catatan.trim()}` }, { link: `/pembayaran/${p.id}` });
      return;
    }
    await advanceAfterApproval(req, p, aps.filter((a) => !a.keputusan && a.id !== ap.id), {}, actor);
  });
}

/**
 * Langkah status setelah satu/lebih persetujuan tercatat (dipakai jalur sistem
 * maupun tanda tangan basah): masih ada yang menunggu → disetujui sebagian dan
 * beri tahu penandatangan berikutnya; semua selesai → disetujui, beri tahu
 * Finance, dan periode ikut disetujui bila semua pengajuannya sudah disetujui.
 */
async function advanceAfterApproval(
  req: Row<"payment_requests">,
  p: Row<"payment_periods">,
  remaining: Row<"payment_approvals">[],
  extra: Partial<Row<"payment_requests">>,
  actor: Actor,
) {
  if (remaining.length) {
    await update("payment_requests", req.id, { ...extra, status: "disetujui_sebagian" }, actor, "setujui sebagian");
    if (remaining[0].user_id) await notify([remaining[0].user_id], "approval_menunggu", { dokumen: `Form Pembayaran ${req.nomor_dokumen}` }, { link: `/pembayaran/${p.id}` });
    return;
  }
  await update("payment_requests", req.id, { ...extra, status: "disetujui" }, actor, "setujui");
  await notify(await usersWithRole("finance"), "approval_menunggu", { dokumen: `Pembayaran ${req.nomor_dokumen} siap dibayar` }, { link: `/pembayaran/${p.id}` });
  const latest = latestRequests(await all("payment_requests", { fresh: true }), p.id);
  if (latest.every((r) => ["disetujui", "dibayar"].includes(r.status))) {
    await update("payment_periods", p.id, { status: "disetujui" }, actor, "disetujui");
  }
}

// ── Approval tanda tangan basah (revisi poin 5) ───────────────────────────
//
// Aturan anti setuju dobel: jalur basah hanya melengkapi penandatangan yang
// MASIH menunggu (persetujuan digital yang sudah ada tetap tercatat "sistem").
// Hanya untuk pengajuan terbaru yang berstatus diajukan/disetujui sebagian,
// diproses di antrean "payment" yang sama dengan tombol Setujui sehingga
// tidak bisa balapan. Setelah itu tidak ada lagi yang menunggu, jadi tombol
// Setujui digital hilang dan unggah basah kedua ditolak.

export type JalurApproval = "sistem" | "basah";

/** Baris lama (kolom kosong) dibaca sebagai "sistem". */
export function jalurOf(v: string | null | undefined): JalurApproval {
  return v === "basah" ? "basah" : "sistem";
}

/** Yang boleh mengunggah form bertanda tangan basah: Koordinator (pengaju), Finance, Super Admin. */
export function canUploadWetSignature(u: SessionUser) {
  return hasRole(u, "super_admin", "koordinator", "finance");
}

export const WET_FILE_MAX = 8 * 1024 * 1024;
export const WET_FILE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif", "application/pdf"];

/** Waktu tersimpan untuk tanggal tanda tangan: hari ini → jam sekarang, lainnya → 12:00 WIB. */
function signedAtIso(date: string) {
  return date === todayWib() ? nowIso() : new Date(`${date}T12:00:00+07:00`).toISOString();
}

export async function approveWetSignature(
  u: SessionUser,
  requestId: string,
  input: { tanggal: Record<string, string>; tanggalSemua?: string; saveFile: () => Promise<string> },
  actor: Actor,
) {
  if (!canUploadWetSignature(u)) throw new RuleError("Hanya Koordinator, Finance, atau Super Admin yang mengunggah form bertanda tangan basah");
  return serialize("payment", async () => {
    const req = await findOrThrow("payment_requests", requestId, { fresh: true });
    if (!["diajukan", "disetujui_sebagian"].includes(req.status)) throw new RuleError(`Pengajuan berstatus ${req.status.replace(/_/g, " ")}; tidak ada persetujuan yang menunggu`);
    const latest = latestRequests(await all("payment_requests", { fresh: true }), req.period_id);
    if (!latest.some((r) => r.id === req.id)) throw new RuleError("Pengajuan ini sudah digantikan revisi yang lebih baru");
    const aps = (await all("payment_approvals", { fresh: true })).filter((a) => a.request_id === requestId).sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0));
    const pending = aps.filter((a) => !a.keputusan);
    if (!pending.length) throw new RuleError("Semua penandatangan sudah menyetujui");
    if (pending.some((a) => selfApproval(u, req, a) && a.user_id === req.diajukan_oleh)) throw new RuleError("Pengaju tercatat sebagai penandatangan yang menunggu; pengaju tidak bisa menyetujui pengajuannya sendiri.");
    const today = todayWib();
    const minDate = req.diajukan_at ? wibParts(req.diajukan_at).date : "";
    const dates = new Map<string, string>();
    for (const a of pending) {
      const d = (input.tanggalSemua || input.tanggal[a.id] || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new RuleError(`Isi tanggal tanda tangan ${a.nama_snapshot || "penandatangan"}`);
      if (d > today) throw new RuleError(`Tanggal tanda tangan ${a.nama_snapshot} tidak boleh setelah hari ini`);
      if (minDate && d < minDate) throw new RuleError(`Tanggal tanda tangan ${a.nama_snapshot} sebelum tanggal pengajuan (${fmtDate(minDate)})`);
      dates.set(a.id, d);
    }
    // File baru disimpan setelah semua pemeriksaan lolos (tidak ada berkas yatim).
    const url = await input.saveFile();
    if (!url) throw new RuleError("Unggah hasil scan/foto form yang sudah ditandatangani");
    const sigs = new Map((await all("signatories")).map((s) => [s.id, s]));
    const uploadedAt = nowIso();
    // Aturan 9: salin nama dan jabatan saat menyetujui (sama seperti jalur sistem).
    await updateWhere(
      "payment_approvals",
      pending.map((a) => a.id),
      (cur) => {
        if (cur.keputusan) return null;
        const sig = cur.signatory_id ? sigs.get(cur.signatory_id) : undefined;
        const d = dates.get(cur.id)!;
        return {
          keputusan: "setuju",
          waktu: signedAtIso(d),
          jalur: "basah",
          catatan: `Tanda tangan basah ${fmtDate(d)} · diunggah oleh ${u.nama} ${fmtDate(wibParts(uploadedAt).date)}`,
          nama_snapshot: sig?.nama || cur.nama_snapshot,
          jabatan_snapshot: sig?.jabatan || cur.jabatan_snapshot,
        };
      },
      actor,
      "setuju (tanda tangan basah)",
    );
    const p = await findOrThrow("payment_periods", req.period_id);
    await advanceAfterApproval(req, p, [], { jalur_approval: "basah", berkas_ttd: url }, actor);
    return { approved: pending.length, url };
  });
}

export async function markPaid(u: SessionUser, requestId: string, input: { file_url: string; tanggal_bayar: string }, actor: Actor) {
  if (!canFinance(u)) throw new RuleError("Hanya Finance yang mencatat pembayaran");
  return serialize("payment", async () => {
    const req = await findOrThrow("payment_requests", requestId, { fresh: true });
    if (req.status !== "disetujui") throw new RuleError("Pengajuan belum disetujui lengkap");
    if (!input.file_url) throw new RuleError("Unggah bukti transfer");
    if (!input.tanggal_bayar) throw new RuleError("Isi tanggal bayar");
    await insert("payment_proofs", { request_id: req.id, user_id: "", file_url: input.file_url, tanggal_bayar: input.tanggal_bayar, diunggah_oleh: u.id }, actor);
    await update("payment_requests", req.id, { status: "dibayar" }, actor, "dibayar");
    const p = await findOrThrow("payment_periods", req.period_id);
    const items = (await all("payment_items", { fresh: true })).filter((i) => i.request_id === req.id && !i.batal);
    const perUser = new Map<string, number>();
    for (const i of items) perUser.set(i.user_id, (perUser.get(i.user_id) ?? 0) + (i.nominal ?? 0));
    for (const [uid, total] of perUser) {
      await notify([uid], "fee_dibayar", { periode: `${fmtDate(p.tgl_mulai)}–${fmtDate(p.tgl_selesai)}`, nominal: "Rp" + Math.round(total).toLocaleString("id-ID") }, { link: "/saya/fee" });
    }
    const latest = latestRequests(await all("payment_requests", { fresh: true }), p.id);
    if (latest.every((r) => r.status === "dibayar")) await update("payment_periods", p.id, { status: "dibayar" }, actor, "dibayar");
  });
}

// ── Ringkasan untuk PDF & laporan ──────────────────────────────────────────

export type FormRow = {
  user_id: string;
  nama: string;
  brand: string;
  peran: string;
  jenis_jam: string;
  jam: number;
  tarif: number;
  nominal: number;
  notes: string;
  rekening: string;
  tglMin: string;
  tglMax: string;
};

/** Satu baris per orang per tarif (dan per catatan manual). */
export function formRows(items: Item[], ctx: Ctx, period?: Row<"payment_periods">): FormRow[] {
  const map = new Map<string, FormRow>();
  for (const i of items) {
    const meta = itemMeta(i, ctx, period);
    const kind = workerKind(i.user_id, ctx.L, i.assignment_id ? ctx.assignment.get(i.assignment_id)?.peran : undefined);
    const key = i.adjustment_id ? `${i.user_id}|adj|${i.adjustment_id}` : `${i.user_id}|${i.jenis_jam}|${i.tarif}`;
    const prof = ctx.L.profile.get(i.user_id);
    const u = ctx.L.user.get(i.user_id);
    const cur = map.get(key) ?? {
      user_id: i.user_id,
      nama: u?.nama_lengkap ?? "-",
      brand: ctx.L.brandName(meta.brand_id),
      peran: kind.jenis.toUpperCase(),
      jenis_jam: i.jenis_jam,
      jam: 0,
      tarif: i.tarif ?? 0,
      nominal: 0,
      notes: i.adjustment_id ? cleanKeterangan(i.keterangan) : i.jenis_jam !== "reguler" ? JENIS_JAM_LABEL[i.jenis_jam] ?? i.jenis_jam : "",
      rekening: prof ? [prof.bank, decrypt(prof.no_rekening), prof.nama_rekening ? `a/n ${prof.nama_rekening}` : ""].filter(Boolean).join(" · ") : "-",
      tglMin: meta.tanggal,
      tglMax: meta.tanggal,
    };
    cur.jam = Math.round((cur.jam + (i.jam_atau_hari ?? 0)) * 100) / 100;
    cur.nominal += i.nominal ?? 0;
    if (meta.tanggal && meta.tanggal < cur.tglMin) cur.tglMin = meta.tanggal;
    if (meta.tanggal > cur.tglMax) cur.tglMax = meta.tanggal;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => a.nama.localeCompare(b.nama) || a.jenis_jam.localeCompare(b.jenis_jam));
}

export function sumNominal(items: { nominal: number | null }[]) {
  return items.reduce((a, i) => a + (i.nominal ?? 0), 0);
}

// ── Cakupan lihat pembayaran per peran ─────────────────────────────────────

/** Penandatangan murni: hanya pengajuan yang mencantumkan dirinya, akses brand diabaikan. */
export function isSignatoryOnly(u: SessionUser) {
  return hasRole(u, "signatory") && !hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr", "brand_approval");
}

/** Brand Approval tanpa peran lintas brand: hanya fee host freelance brand-nya (matriks fee_host LB). */
export function isBrandApprovalOnly(u: SessionUser) {
  return hasRole(u, "brand_approval") && u.brandIds !== "all";
}

/** Item ini fee host (bukan OP, bukan lembur in-house)? */
export function isHostFeeItem(item: Item, ctx: Ctx, period?: Row<"payment_periods">) {
  if (period && period.jenis !== "mingguan_freelance") return false;
  const asg = item.assignment_id ? ctx.assignment.get(item.assignment_id) : undefined;
  if (asg) return asg.peran === "host";
  const rate = item.rate_id ? ctx.rates.find((r) => r.id === item.rate_id) : undefined;
  if (rate) return rate.peran === "host";
  const roles = ctx.L.rolesOf(item.user_id);
  return roles.includes("host_freelance") && !roles.some((r) => r.startsWith("op_"));
}

/**
 * Satu aturan untuk semua halaman & dokumen pembayaran:
 *  - peran lintas brand (super admin, manager, koordinator, finance, HR): semua
 *  - Brand Approval: brand-nya, hanya periode freelance dan item fee host
 *  - Penandatangan murni: hanya pengajuan di rantai persetujuannya
 */
export function paymentScope(u: SessionUser, ctx: Ctx, approvals: Row<"payment_approvals">[]) {
  const signer = approverRequestIds(u, approvals);
  const sigOnly = isSignatoryOnly(u);
  const baOnly = isBrandApprovalOnly(u);
  const brandOk = (brandId: string) => !sigOnly && (u.brandIds === "all" || canSeeBrand(u, brandId));
  return {
    signer,
    periodOk: (p: Row<"payment_periods">, requests?: Row<"payment_requests">[]) => {
      if (sigOnly) return (requests ?? []).some((r) => r.period_id === p.id && signer.has(r.id));
      if (baOnly) return p.jenis === "mingguan_freelance" || (requests ?? []).some((r) => r.period_id === p.id && signer.has(r.id));
      return true;
    },
    requestOk: (r: Row<"payment_requests">, p?: Row<"payment_periods">) =>
      signer.has(r.id) || (brandOk(r.brand_id) && (!baOnly || !p || p.jenis === "mingguan_freelance")),
    itemOk: (i: Item, p?: Row<"payment_periods">) =>
      signer.has(i.request_id ?? "") || (brandOk(itemMeta(i, ctx, p).brand_id) && (!baOnly || isHostFeeItem(i, ctx, p))),
    brandOk,
  };
}
