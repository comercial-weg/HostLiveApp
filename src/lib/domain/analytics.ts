import "server-only";
import { all, Row } from "../db";
import { SessionUser, hasRole, isHostOrOp, isManagerial, isOpOnly } from "../rbac";
import { getSettings } from "../settings";
import { EventLabel, eventLabel, eventRules } from "./event-label";
import { addDays, todayWib, wibParts } from "../time";
import { loadLookups, Lookups } from "./common";
import { activeAssignments, anomaliOf, computeMetrics, durationHours, Metrics, slotKey } from "./tracker";

/**
 * M6 Dashboard, rincian performa per orang, dan leaderboard.
 * Hanya laporan berstatus "diverifikasi" yang dihitung untuk angka penjualan/trafik.
 */

export type Filters = {
  from: string;
  to: string;
  brand: string;
  platform: string;
  user: string;
  hari: string; // "0".."6" (0 = Minggu) atau ""
  jam: string; // jam mulai "0".."23" atau ""
  /** Jenis live: "" | "biasa" | "kampanye" | jenis kampanye (payday, double_date, ...). */
  kampanye: string;
};

type SP = Record<string, string | string[] | undefined>;

export function parseFilters(sp: SP): Filters {
  const g = (k: string) => (Array.isArray(sp[k]) ? (sp[k] as string[])[0] : (sp[k] as string)) ?? "";
  const today = todayWib();
  const to = /^\d{4}-\d{2}-\d{2}$/.test(g("to")) ? g("to") : today;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(g("from")) ? g("from") : addDays(to, -27);
  const k = g("kampanye");
  return { from, to, brand: g("brand"), platform: g("platform"), user: g("user"), hari: g("hari"), jam: g("jam"), kampanye: /^[a-z_]{1,20}$/.test(k) ? k : "" };
}

export function filterQuery(f: Partial<Filters>, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) p.set(k, String(v));
  return p.toString();
}

export function previousPeriod(f: Filters): Filters {
  const days = Math.round((new Date(f.to).getTime() - new Date(f.from).getTime()) / 86_400_000) + 1;
  return { ...f, from: addDays(f.from, -days), to: addDays(f.from, -1) };
}

const nz = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? 0 : v);
const ratio = (a: number, b: number) => (b ? a / b : null);

export function median(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export type Raw = Awaited<ReturnType<typeof loadRaw>>;

export async function loadRaw() {
  const [sessions, reports, assignments, attendance, leaves, swaps, checklists, paymentItems, reportProducts, products, weeks, certifications, acks, campaigns] = await Promise.all([
    all("live_sessions"),
    all("live_reports"),
    all("session_assignments"),
    all("attendance_logs"),
    all("leave_requests"),
    all("swap_requests"),
    all("prelive_checklists"),
    all("payment_items"),
    all("live_report_products"),
    all("products"),
    all("schedule_weeks"),
    all("certifications"),
    all("article_acknowledgements"),
    all("campaigns"),
  ]);
  const L = await loadLookups();
  const settings = await getSettings();
  const campaignJenis = new Map(campaigns.map((c) => [c.id, c.jenis]));
  const rules = eventRules(settings);
  return {
    // Spesifikasi L3–L5: label Payday/Twindate per sesi (kalender kampanye + tanggal di Pengaturan).
    eventBySession: new Map(sessions.map((s) => [s.id, eventLabel(s, campaignJenis, rules)])),
    L, sessions, reports, assignments, attendance, leaves, swaps, checklists, paymentItems, reportProducts, products, weeks, certifications, acks, campaigns,
    campaignJenis,
    sessionById: new Map(sessions.map((s) => [s.id, s])),
    reportBySession: new Map(reports.map((r) => [r.session_id, r])),
    asgById: new Map(assignments.map((a) => [a.id, a])),
  };
}

export type SessionRow = {
  s: Row<"live_sessions">;
  r?: Row<"live_reports">;
  m?: Metrics;
  asg: Row<"session_assignments">[];
  hosts: string[];
  ops: string[];
  verified: boolean;
  hour: number;
  weekday: number; // 0 = Minggu
  /** Label Payday/Twindate (L3–L5); "" = sesi reguler. */
  event: EventLabel;
};

/** Rata-rata per slot (brand+platform+jam) dari laporan terverifikasi: gmv/jam, gpm, konversi. */
export function slotStats(raw: Raw, from?: string, to?: string) {
  const acc = new Map<string, { gmv: number; jam: number; views: number; pembeli: number; peak: number; n: number }>();
  for (const r of raw.reports) {
    if (r.status !== "diverifikasi") continue;
    const s = raw.sessionById.get(r.session_id);
    if (!s || (from && s.tanggal < from) || (to && s.tanggal > to)) continue;
    const k = slotKey(s);
    const c = acc.get(k) ?? { gmv: 0, jam: 0, views: 0, pembeli: 0, peak: 0, n: 0 };
    c.gmv += nz(r.gmv);
    c.jam += durationHours(r, s);
    c.views += nz(r.views);
    c.pembeli += nz(r.pesanan);
    c.peak += nz(r.peak_viewers);
    c.n++;
    acc.set(k, c);
  }
  return new Map(
    [...acc].map(([k, c]) => [
      k,
      { gmv_jam: ratio(c.gmv, c.jam), gpm: c.views ? (c.gmv / c.views) * 1000 : null, konversi: ratio(c.pembeli, c.views), n: c.n }, // c.pembeli = pesanan (L7)
    ]),
  );
}

function scopeOk(u: SessionUser, brandId: string) {
  return u.brandIds === "all" || u.brandIds.includes(brandId);
}

/** Sesi dalam lingkup user dan filter, dengan laporan dan metrik (metrik hanya jika diverifikasi). */
export function sessionRows(u: SessionUser, raw: Raw, f: Filters, slotAvg = slotStats(raw)): SessionRow[] {
  const out: SessionRow[] = [];
  for (const s of raw.sessions) {
    if (!scopeOk(u, s.brand_id)) continue;
    if (s.tanggal < f.from || s.tanggal > f.to) continue;
    if (f.brand && s.brand_id !== f.brand) continue;
    if (f.platform && s.platform_id !== f.platform) continue;
    const p = wibParts(s.mulai_at);
    if (f.hari !== "" && String(p.weekday) !== f.hari) continue;
    if (f.jam !== "" && String(p.hour) !== f.jam) continue;
    if (f.kampanye === "kampanye" && !s.campaign_id) continue;
    if (f.kampanye === "biasa" && s.campaign_id) continue;
    // L4: "tanpa payday dan twindate" memakai label otomatis, bukan hanya kalender kampanye.
    if (f.kampanye === "reguler" && raw.eventBySession.get(s.id)) continue;
    if (f.kampanye === "event" && !raw.eventBySession.get(s.id)) continue;
    if (f.kampanye && !["kampanye", "biasa", "reguler", "event"].includes(f.kampanye) && raw.campaignJenis.get(s.campaign_id) !== f.kampanye) continue;
    const asg = activeAssignments(raw.assignments, s.id);
    if (f.user && !asg.some((a) => a.user_id === f.user)) continue;
    const r = raw.reportBySession.get(s.id);
    const verified = r?.status === "diverifikasi";
    out.push({
      s,
      r,
      m: verified && r ? computeMetrics(r, s, { slotAvgGmvJam: slotAvg.get(slotKey(s))?.gmv_jam }) : undefined,
      asg,
      hosts: asg.filter((a) => a.peran === "host").map((a) => a.user_id),
      ops: asg.filter((a) => a.peran === "op").map((a) => a.user_id),
      verified,
      hour: p.hour,
      weekday: p.weekday,
      event: raw.eventBySession.get(s.id) ?? "",
    });
  }
  return out.sort((a, b) => a.s.mulai_at.localeCompare(b.s.mulai_at));
}

export type Summary = ReturnType<typeof summarize>;

export function summarize(rows: SessionRow[]) {
  const v = rows.filter((x) => x.verified && x.r);
  let gmv = 0, jam = 0, pesanan = 0, views = 0, pembeli = 0, klik = 0, atc = 0, items = 0, impresi = 0, biaya = 0, gmvIklan = 0;
  let viewers = 0, likes = 0, komentar = 0, share = 0, follower = 0, impresiLive = 0, avdSum = 0, avdN = 0;
  for (const x of v) {
    const r = x.r!;
    gmv += nz(r.gmv);
    jam += x.m?.jam ?? 0;
    pesanan += nz(r.pesanan);
    views += nz(r.views);
    pembeli += nz(r.pembeli);
    klik += nz(r.klik_produk);
    atc += nz(r.add_to_cart);
    items += nz(r.item_terjual);
    impresi += nz(r.impresi_produk);
    biaya += nz(r.biaya_iklan);
    if (nz(r.biaya_iklan) > 0) gmvIklan += nz(r.gmv);
    viewers += nz(r.penonton_unik);
    likes += nz(r.likes);
    komentar += nz(r.komentar);
    share += nz(r.share);
    follower += nz(r.follower_baru);
    impresiLive += nz(r.tayangan_feed);
    if (r.avg_watch_detik !== null && r.avg_watch_detik !== undefined) {
      avdSum += nz(r.avg_watch_detik);
      avdN++;
    }
  }
  const engagement = likes + komentar + share;
  return {
    sesi: v.length, gmv, jam, pesanan, views, pembeli, klik, atc, items, impresi, biaya, gmvIklan,
    gmv_jam: ratio(gmv, jam),
    gpm: views ? (gmv / views) * 1000 : null,
    // L7: konversi = pesanan / penonton (kedua platform).
    konversi: ratio(pesanan, views),
    aov: ratio(gmv, pesanan),
    roas: ratio(gmvIklan, biaya),
    // Poin 11.1: KPI tambahan (nama metrik diseragamkan antarplatform, lihat kpi.ts).
    viewers, likes, komentar, share, follower, engagement,
    impresi_live: impresiLive,
    er: ratio(engagement, views),
    avd: avdN ? avdSum / avdN : null,
    ttr: ratio(views, impresiLive),
    ctr: ratio(klik, impresi),
    co_rate: ratio(pesanan, klik),
    gmv_sesi: ratio(gmv, v.length),
  };
}

/** Breakdown per hari (poin 11.1): nilai metrik terpilih per tanggal, total dan per platform. */
export function dailyBreakdown(rows: SessionRow[], L: Lookups, f: Filters, metrik: string) {
  const dates: string[] = [];
  for (let d = f.from; d <= f.to; d = addDays(d, 1)) dates.push(d);
  const val = (list: SessionRow[]) => {
    const v = (summarize(list) as unknown as Record<string, number | null>)[metrik];
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  };
  const byDate = new Map<string, SessionRow[]>();
  for (const x of rows) byDate.set(x.s.tanggal, [...(byDate.get(x.s.tanggal) ?? []), x]);
  const platforms = [...new Set(rows.filter((x) => x.verified).map((x) => x.s.platform_id))];
  const total = dates.map((d) => val(byDate.get(d) ?? []));
  const series = [
    { name: "Total", values: total },
    ...(platforms.length > 1 ? platforms.map((p) => ({ name: L.platformName(p), values: dates.map((d) => val((byDate.get(d) ?? []).filter((x) => x.s.platform_id === p))) })) : []),
  ];
  const lengkap = dates.map((d) => {
    const list = (byDate.get(d) ?? []).filter((x) => !["batal", "kosong"].includes(x.s.status) && x.s.selesai_at < new Date().toISOString());
    return { selesai: list.length, terverifikasi: list.filter((x) => x.verified).length };
  });
  return { dates, series, lengkap };
}

/** Kelengkapan data (poin 11.5): sesi selesai tanpa laporan terverifikasi tidak dihitung sebagai nol. */
export function dataCompleteness(rows: SessionRow[]) {
  const now = new Date().toISOString();
  const selesai = rows.filter((x) => x.s.status !== "batal" && x.s.selesai_at < now && (x.asg.length > 0 || x.verified));
  const terverifikasi = selesai.filter((x) => x.verified).length;
  const menunggu = selesai.filter((x) => x.r && x.r.status === "diajukan").length;
  return { selesai: selesai.length, terverifikasi, menunggu, belum: selesai.length - terverifikasi - menunggu };
}

export function change(cur: number | null, prev: number | null) {
  if (cur === null || prev === null || prev === 0) return null;
  return (cur - prev) / prev;
}

/** Heatmap hari × jam. Baris = hari Senin..Minggu, kolom = jam mulai. */
export function heatmap(rows: SessionRow[]) {
  const cells = new Map<string, { views: number; peak: number; gmv: number; jam: number; n: number }>();
  for (const x of rows) {
    if (!x.verified || !x.r) continue;
    const k = `${x.weekday}|${x.hour}`;
    const c = cells.get(k) ?? { views: 0, peak: 0, gmv: 0, jam: 0, n: 0 };
    c.views += nz(x.r.views);
    c.peak += nz(x.r.peak_viewers);
    c.gmv += nz(x.r.gmv);
    c.jam += x.m?.jam ?? 0;
    c.n++;
    cells.set(k, c);
  }
  const hours = [...new Set(rows.map((x) => x.hour))].sort((a, b) => a - b);
  return {
    hours,
    days: [1, 2, 3, 4, 5, 6, 0],
    get: (wd: number, h: number) => {
      const c = cells.get(`${wd}|${h}`);
      return c ? { avgViews: c.views / c.n, avgPeak: c.peak / c.n, gmvJam: ratio(c.gmv, c.jam), gmv: c.gmv, n: c.n } : null;
    },
  };
}

export function slotRanking(rows: SessionRow[], L: Lookups) {
  const acc = new Map<string, { brand: string; platform: string; hour: number; gmv: number; jam: number; views: number; pembeli: number; pesanan: number; n: number }>();
  for (const x of rows) {
    if (!x.verified || !x.r) continue;
    const k = slotKey(x.s);
    const c = acc.get(k) ?? { brand: x.s.brand_id, platform: x.s.platform_id, hour: x.hour, gmv: 0, jam: 0, views: 0, pembeli: 0, pesanan: 0, n: 0 };
    c.gmv += nz(x.r.gmv);
    c.jam += x.m?.jam ?? 0;
    c.views += nz(x.r.views);
    c.pembeli += nz(x.r.pembeli);
    c.pesanan += nz(x.r.pesanan);
    c.n++;
    acc.set(k, c);
  }
  return [...acc.values()]
    .map((c) => ({ ...c, label: `${L.brandName(c.brand)} · ${L.platformName(c.platform)} · ${String(c.hour).padStart(2, "0")}.00`, gmv_jam: ratio(c.gmv, c.jam), views_jam: ratio(c.views, c.jam), konversi: ratio(c.pesanan, c.views) }))
    .sort((a, b) => nz(b.gmv_jam) - nz(a.gmv_jam));
}

export function trend(rows: SessionRow[], L: Lookups, f: Filters) {
  const dates: string[] = [];
  for (let d = f.from; d <= f.to; d = addDays(d, 1)) dates.push(d);
  const platforms = [...new Set(rows.filter((x) => x.verified).map((x) => x.s.platform_id))];
  const series = platforms.map((p) => ({
    name: L.platformName(p),
    gmv: dates.map((d) => rows.filter((x) => x.verified && x.s.platform_id === p && x.s.tanggal === d).reduce((a, x) => a + nz(x.r?.gmv), 0)),
    views: dates.map((d) => rows.filter((x) => x.verified && x.s.platform_id === p && x.s.tanggal === d).reduce((a, x) => a + nz(x.r?.views), 0)),
  }));
  return { dates, series };
}

export function topProducts(rows: SessionRow[], raw: Raw, limit = 10) {
  const reportIds = new Map(rows.filter((x) => x.verified && x.r).map((x) => [x.r!.id, x]));
  const acc = new Map<string, { qty: number; gmv: number; sesi: number; hosts: Map<string, number> }>();
  for (const p of raw.reportProducts) {
    const x = reportIds.get(p.report_id);
    if (!x) continue;
    const c = acc.get(p.product_id) ?? { qty: 0, gmv: 0, sesi: 0, hosts: new Map() };
    c.qty += nz(p.qty);
    c.gmv += nz(p.gmv);
    c.sesi++;
    for (const h of x.hosts) c.hosts.set(h, (c.hosts.get(h) ?? 0) + nz(p.qty));
    acc.set(p.product_id, c);
  }
  const prod = new Map(raw.products.map((p) => [p.id, p]));
  return [...acc]
    .map(([id, c]) => {
      const topHost = [...c.hosts].sort((a, b) => b[1] - a[1])[0]?.[0];
      return { id, nama: prod.get(id)?.nama ?? id, sku: prod.get(id)?.sku ?? "", brand: raw.L.brandName(prod.get(id)?.brand_id ?? ""), ...c, topHost: topHost ? raw.L.userName(topHost) : "-" };
    })
    .sort((a, b) => b.qty - a.qty || b.gmv - a.gmv)
    .slice(0, limit);
}

// ── Statistik per orang ───────────────────────────────────────────────────

export type PersonStats = {
  user_id: string;
  nama: string;
  peran: "host" | "op";
  sesi: number;
  menit_terjadwal: number;
  menit_aktual: number;
  jam_per_brand: Record<string, number>;
  /** Total per platform dari laporan terverifikasi (dasar perbandingan L8). */
  per_platform: Record<string, { gmv: number; jam: number; views: number; pesanan: number }>;
  jam_per_waktu: { pagi: number; siang: number; malam: number; tengah_malam: number };
  sesi_terverifikasi: number;
  /** H3: jumlah sesi multi-host yang penjualannya dibagi sesuai jam (angka estimasi). */
  sesi_estimasi: number;
  /** Bagian dari sesi_estimasi yang dibagi rata karena tanpa porsi jam dan tanpa absen (perlu dicek). */
  sesi_bagi_rata: number;
  jam_live: number;
  views: number;
  penonton_unik: number;
  peak_rata: number | null;
  avg_concurrent_rata: number | null;
  gmv: number;
  pesanan: number;
  pembeli: number;
  items: number;
  komentar: number;
  follower: number;
  gmv_jam: number | null;
  pesanan_jam: number | null;
  penonton_jam: number | null;
  gpm: number | null;
  konversi: number | null;
  aov: number | null;
  daya_tahan: number | null;
  komentar_per_1000: number | null;
  follower_per_1000: number | null;
  idx_gmv_jam: number | null;
  idx_gpm: number | null;
  idx_konversi: number | null;
  // Poin 11/12: host leaderboard (satu sumber dengan dashboard).
  klik: number;
  impresi: number;
  gmv_sesi: number | null;
  ctr: number | null;
  co_rate: number | null;
  /** Sesi terjadwal yang sudah lewat (penyebut kehadiran & kelengkapan laporan). */
  sesi_lewat: number;
  /** Sesi terjadwal yang sudah lewat dan laporannya terverifikasi. */
  laporan_lengkap: number | null;
  tepat_waktu: number;
  terlambat: number;
  menit_terlambat: number;
  pulang_awal: number;
  tidak_hadir: number;
  lupa_checkout: number;
  luar_lokasi: number;
  manual: number;
  hadir_total: number;
  kehadiran: number | null; // (tepat + terlambat) / dijadwalkan yang sudah lewat
  ketepatan: number | null; // tepat / (tepat + terlambat + tidak hadir)
  izin: number;
  sakit: number;
  sakit_tanpa_surat: number;
  libur: number;
  izin_mendadak: number;
  tukar_shift: number;
  ambil_slot: number;
  laporan_diisi: number;
  laporan_tepat: number;
  laporan_dikembalikan: number;
  laporan_anomali: number;
  laporan_lolos: number;
  checklist_wajib: number;
  checklist_lengkap: number;
  gangguan_dilaporkan: number;
  peringatan: number;
  sertifikat: number;
  artikel_dibaca: number;
  sesi_terbaik?: { id: string; gmv_jam: number | null; idx: number | null };
  sesi_terburuk?: { id: string; gmv_jam: number | null; idx: number | null };
  produk_terlaris: { nama: string; qty: number }[];
};

function timeBucket(hour: number): keyof PersonStats["jam_per_waktu"] {
  if (hour >= 5 && hour < 11) return "pagi";
  if (hour >= 11 && hour < 17) return "siang";
  if (hour >= 17 && hour < 22) return "malam";
  return "tengah_malam";
}

/** Statistik semua orang yang bertugas di sesi-sesi tersebut. */
export function personStats(raw: Raw, rows: SessionRow[], f: Pick<Filters, "from" | "to">, slotAvg = slotStats(raw)): Map<string, PersonStats> {
  const out = new Map<string, PersonStats>();
  const now = new Date().toISOString();
  const prod = new Map(raw.products.map((p) => [p.id, p]));
  const idxAcc = new Map<string, { g: number; p: number; k: number; wg: number; wp: number; wk: number }>();
  const productAcc = new Map<string, Map<string, number>>();
  const peakAcc = new Map<string, { peak: number; conc: number; nPeak: number; nConc: number }>();

  const get = (uid: string, peran: "host" | "op"): PersonStats => {
    let p = out.get(uid);
    if (!p) {
      p = {
        user_id: uid, nama: raw.L.userName(uid), peran,
        sesi: 0, menit_terjadwal: 0, menit_aktual: 0, jam_per_brand: {}, per_platform: {}, jam_per_waktu: { pagi: 0, siang: 0, malam: 0, tengah_malam: 0 },
        sesi_terverifikasi: 0, sesi_estimasi: 0, sesi_bagi_rata: 0, jam_live: 0, views: 0, penonton_unik: 0, peak_rata: null, avg_concurrent_rata: null,
        gmv: 0, pesanan: 0, pembeli: 0, items: 0, komentar: 0, follower: 0,
        gmv_jam: null, pesanan_jam: null, penonton_jam: null, gpm: null, konversi: null, aov: null, daya_tahan: null, komentar_per_1000: null, follower_per_1000: null,
        idx_gmv_jam: null, idx_gpm: null, idx_konversi: null,
        klik: 0, impresi: 0, gmv_sesi: null, ctr: null, co_rate: null, sesi_lewat: 0, laporan_lengkap: null,
        tepat_waktu: 0, terlambat: 0, menit_terlambat: 0, pulang_awal: 0, tidak_hadir: 0, lupa_checkout: 0, luar_lokasi: 0, manual: 0, hadir_total: 0,
        kehadiran: null, ketepatan: null,
        izin: 0, sakit: 0, sakit_tanpa_surat: 0, libur: 0, izin_mendadak: 0, tukar_shift: 0, ambil_slot: 0,
        laporan_diisi: 0, laporan_tepat: 0, laporan_dikembalikan: 0, laporan_anomali: 0, laporan_lolos: 0,
        checklist_wajib: 0, checklist_lengkap: 0, gangguan_dilaporkan: 0, peringatan: 0, sertifikat: 0, artikel_dibaca: 0,
        produk_terlaris: [],
      };
      out.set(uid, p);
    }
    return p;
  };

  const attByAsg = new Map<string, Row<"attendance_logs">[]>();
  for (const l of raw.attendance) {
    if (l.status === "ditolak") continue;
    const list = attByAsg.get(l.assignment_id) ?? [];
    if (l.aktif) list.unshift(l);
    else list.push(l);
    attByAsg.set(l.assignment_id, list);
  }
  const weekById = new Map(raw.weeks.map((w) => [w.id, w]));
  const dijadwalkanLewat = new Map<string, number>();
  const verifLewat = new Map<string, number>();
  const hadirLewat = new Map<string, number>();
  const best = new Map<string, { id: string; gmv_jam: number | null; idx: number | null }[]>();

  // Spesifikasi H3: sesi dengan beberapa host → penjualan dibagi sesuai jam tiap host (estimasi).
  // Urutan sumber jam: porsi jam di jadwal → jam absen masuk–pulang → dibagi rata.
  const menitAbsen = (aid: string) => {
    const logs = attByAsg.get(aid) ?? [];
    const m = logs.find((l) => l.jenis === "masuk"), pl = logs.find((l) => l.jenis === "pulang");
    return m?.waktu_server && pl?.waktu_server ? Math.max(0, (new Date(pl.waktu_server).getTime() - new Date(m.waktu_server).getTime()) / 60_000) : 0;
  };
  const bagiRata = (x: SessionRow) => {
    const hs = x.asg.filter((h) => h.peran !== "op");
    return hs.length > 1 && !hs.some((h) => nz(h.porsi_jam) > 0) && !hs.some((h) => menitAbsen(h.id) > 0);
  };
  const hostShare = (x: SessionRow, a: Row<"session_assignments">) => {
    const hs = x.asg.filter((h) => h.peran !== "op");
    if (hs.length <= 1) return 1;
    const porsi = hs.map((h) => nz(h.porsi_jam));
    if (porsi.some((v) => v > 0)) return porsi.reduce((t, v) => t + v, 0) ? nz(a.porsi_jam) / porsi.reduce((t, v) => t + v, 0) : 1 / hs.length;
    const absen = hs.map((h) => menitAbsen(h.id));
    const tot = absen.reduce((t, v) => t + v, 0);
    // Tanpa porsi dan tanpa absen: dibagi rata sementara, ditandai untuk dicek koordinator (jawaban Rafly no. 16).
    return tot ? menitAbsen(a.id) / tot : 1 / hs.length;
  };

  const peranCount = new Map<string, { host: number; op: number }>();
  for (const x of rows) {
    const past = x.s.selesai_at < now;
    const sMin = Math.round((new Date(x.s.selesai_at).getTime() - new Date(x.s.mulai_at).getTime()) / 60_000);
    for (const a of x.asg) {
      const peran = (a.peran === "op" ? "op" : "host") as "host" | "op";
      const p = get(a.user_id, peran);
      const sh = peran === "host" ? hostShare(x, a) : 1;
      const pc = peranCount.get(a.user_id) ?? { host: 0, op: 0 };
      pc[peran]++;
      peranCount.set(a.user_id, pc);
      p.sesi++;
      p.menit_terjadwal += sMin;
      p.jam_per_brand[x.s.brand_id] = (p.jam_per_brand[x.s.brand_id] ?? 0) + sMin / 60;
      p.jam_per_waktu[timeBucket(x.hour)] += sMin / 60;
      const logs = attByAsg.get(a.id) ?? [];
      const masuk = logs.find((l) => l.jenis === "masuk");
      const pulang = logs.find((l) => l.jenis === "pulang");
      if (masuk && pulang && masuk.waktu_server && pulang.waktu_server) {
        p.menit_aktual += Math.max(0, Math.round((new Date(pulang.waktu_server).getTime() - new Date(masuk.waktu_server).getTime()) / 60_000));
      }
      // K2: izin/sakit/libur yang disetujui tidak dihitung sebagai jadwal (tukar shift resmi
      // sudah keluar dari daftar karena status "diganti").
      const hadir = a.status === "hadir" || a.status === "terlambat";
      const izin = !hadir && raw.leaves.some((l) => l.user_id === a.user_id && l.status === "disetujui" && l.tgl_mulai <= x.s.tanggal && (l.tgl_selesai || l.tgl_mulai) >= x.s.tanggal);
      if (past && !izin) {
        dijadwalkanLewat.set(a.user_id, (dijadwalkanLewat.get(a.user_id) ?? 0) + 1);
        if (x.verified) verifLewat.set(a.user_id, (verifLewat.get(a.user_id) ?? 0) + 1);
        if (a.status === "hadir" || a.status === "terlambat") hadirLewat.set(a.user_id, (hadirLewat.get(a.user_id) ?? 0) + 1);
      }
      if (a.status === "hadir") p.tepat_waktu++;
      if (a.status === "terlambat") {
        p.terlambat++;
        p.menit_terlambat += nz(a.menit_terlambat) || nz(masuk?.menit_selisih);
      }
      if (a.status === "tidak_hadir") p.tidak_hadir++;
      if (pulang?.status === "pulang_awal") p.pulang_awal++;
      if (pulang?.status === "otomatis_tutup") p.lupa_checkout++;
      if (logs.some((l) => l.status === "luar_lokasi")) p.luar_lokasi++;
      if (logs.some((l) => l.is_manual)) p.manual++;
      const w = weekById.get(x.s.week_id);
      if (w?.published_at && a.created_at > w.published_at) p.ambil_slot++;
      // Checklist (OP, atau host di sesi tanpa OP)
      if (past && (peran === "op" || x.ops.length === 0)) {
        p.checklist_wajib++;
        // Spesifikasi C1: daftar kesiapan sebelum live dihapus; skor checklist memakai serah terima.
        const c = raw.checklists.find((c) => c.session_id === x.s.id && c.jenis === "serah_terima");
        if (c?.status === "lengkap") p.checklist_lengkap++;
        if (raw.checklists.some((k) => k.session_id === x.s.id && k.diisi_oleh === a.user_id && k.status === "ada_kendala")) p.gangguan_dilaporkan++;
      }
      if (x.verified && x.r && x.m) {
        const r = x.r;
        p.sesi_terverifikasi++;
        if (sh < 1) p.sesi_estimasi++;
        if (sh < 1 && bagiRata(x)) p.sesi_bagi_rata++;
        p.jam_live += x.m.jam * sh;
        const pp = (p.per_platform[x.s.platform_id] ??= { gmv: 0, jam: 0, views: 0, pesanan: 0 });
        pp.gmv += nz(r.gmv) * sh;
        pp.jam += x.m.jam * sh;
        pp.views += nz(r.views) * sh;
        pp.pesanan += nz(r.pesanan) * sh;
        p.views += nz(r.views) * sh;
        p.penonton_unik += nz(r.penonton_unik) * sh;
        p.gmv += nz(r.gmv) * sh;
        p.pesanan += nz(r.pesanan) * sh;
        p.pembeli += nz(r.pembeli) * sh;
        p.items += nz(r.item_terjual) * sh;
        p.komentar += nz(r.komentar) * sh;
        p.follower += nz(r.follower_baru) * sh;
        p.klik += nz(r.klik_produk) * sh;
        p.impresi += nz(r.impresi_produk) * sh;
        p.peringatan += nz(r.jumlah_peringatan);
        const pk = peakAcc.get(a.user_id) ?? { peak: 0, conc: 0, nPeak: 0, nConc: 0 };
        if (r.peak_viewers !== null) {
          pk.peak += nz(r.peak_viewers);
          pk.nPeak++;
        }
        if (r.avg_concurrent !== null) {
          pk.conc += nz(r.avg_concurrent);
          pk.nConc++;
        }
        peakAcc.set(a.user_id, pk);
        const avg = slotAvg.get(slotKey(x.s));
        const ia = idxAcc.get(a.user_id) ?? { g: 0, p: 0, k: 0, wg: 0, wp: 0, wk: 0 };
        const w = (x.m.jam || 1) * sh;
        if (avg?.gmv_jam && x.m.gmv_jam !== null) {
          ia.g += (x.m.gmv_jam / avg.gmv_jam) * 100 * w;
          ia.wg += w;
        }
        if (avg?.gpm && x.m.gpm !== null) {
          ia.p += (x.m.gpm / avg.gpm) * 100 * w;
          ia.wp += w;
        }
        if (avg?.konversi && x.m.konversi !== null) {
          ia.k += (x.m.konversi / avg.konversi) * 100 * w;
          ia.wk += w;
        }
        idxAcc.set(a.user_id, ia);
        const bl = best.get(a.user_id) ?? [];
        bl.push({ id: x.s.id, gmv_jam: x.m.gmv_jam, idx: x.m.indeks_slot });
        best.set(a.user_id, bl);
        if (peran === "host") {
          const pa = productAcc.get(a.user_id) ?? new Map<string, number>();
          for (const rp of raw.reportProducts.filter((q) => q.report_id === r.id)) pa.set(rp.product_id, (pa.get(rp.product_id) ?? 0) + nz(rp.qty));
          productAcc.set(a.user_id, pa);
        }
      }
    }
    // Laporan (pengisi)
    if (x.r && ["diajukan", "diverifikasi", "dikembalikan"].includes(x.r.status) && x.r.diisi_oleh && out.has(x.r.diisi_oleh)) {
      const p = out.get(x.r.diisi_oleh)!;
      p.laporan_diisi++;
      if (!x.r.terlambat) p.laporan_tepat++;
      if (x.r.catatan_verifikasi && x.r.catatan_verifikasi.trim() && !x.r.catatan_verifikasi.startsWith("Diverifikasi tanpa")) p.laporan_dikembalikan++;
      else if (x.r.status === "diverifikasi") p.laporan_lolos++;
      if ((anomaliOf(x.r).temuan ?? []).length) p.laporan_anomali++;
    }
  }

  // Izin, sakit, libur, tukar shift dalam periode
  for (const l of raw.leaves) {
    const p = out.get(l.user_id);
    if (!p || l.status !== "disetujui") continue;
    if (l.tgl_mulai > f.to || (l.tgl_selesai || l.tgl_mulai) < f.from) continue;
    if (l.jenis === "izin") p.izin++;
    if (l.jenis === "sakit") {
      p.sakit++;
      if (!l.bukti_url) p.sakit_tanpa_surat++;
    }
    if (l.jenis === "libur") p.libur++;
    const lead = (new Date(l.tgl_mulai + "T00:00:00+07:00").getTime() - new Date(l.created_at).getTime()) / 86_400_000;
    if (l.jenis !== "libur" && lead < 1) p.izin_mendadak++;
  }
  for (const sw of raw.swaps) {
    if (sw.status !== "disetujui") continue;
    const a = raw.asgById.get(sw.from_assignment_id);
    if (!a) continue;
    const s = raw.sessionById.get(a.session_id);
    if (!s || s.tanggal < f.from || s.tanggal > f.to) continue;
    const p = out.get(a.user_id);
    if (p) p.tukar_shift++;
  }

  for (const p of out.values()) {
    // Peran utama dalam periode = peran yang paling sering dijalani (seri → host), bukan penugasan pertama.
    const pc = peranCount.get(p.user_id);
    if (pc) p.peran = pc.op > pc.host ? "op" : "host";
    p.gmv_jam = ratio(p.gmv, p.jam_live);
    p.pesanan_jam = ratio(p.pesanan, p.jam_live);
    p.penonton_jam = ratio(p.views, p.jam_live);
    p.gpm = p.views ? (p.gmv / p.views) * 1000 : null;
    p.konversi = ratio(p.pesanan, p.views);
    p.aov = ratio(p.gmv, p.pesanan);
    p.gmv_sesi = ratio(p.gmv, p.sesi_terverifikasi);
    p.ctr = ratio(p.klik, p.impresi);
    p.co_rate = ratio(p.pesanan, p.klik);
    p.komentar_per_1000 = p.views && p.komentar ? (p.komentar / p.views) * 1000 : null;
    p.follower_per_1000 = p.views && p.follower ? (p.follower / p.views) * 1000 : null;
    const pk = peakAcc.get(p.user_id);
    if (pk) {
      p.peak_rata = pk.nPeak ? pk.peak / pk.nPeak : null;
      p.avg_concurrent_rata = pk.nConc ? pk.conc / pk.nConc : null;
      p.daya_tahan = p.peak_rata && p.avg_concurrent_rata !== null ? p.avg_concurrent_rata / p.peak_rata : null;
    }
    const ia = idxAcc.get(p.user_id);
    if (ia) {
      p.idx_gmv_jam = ia.wg ? ia.g / ia.wg : null;
      p.idx_gpm = ia.wp ? ia.p / ia.wp : null;
      p.idx_konversi = ia.wk ? ia.k / ia.wk : null;
    }
    p.hadir_total = p.tepat_waktu + p.terlambat;
    const lewat = dijadwalkanLewat.get(p.user_id) ?? 0;
    // Kehadiran vs jadwal: hanya sesi yang sudah lewat di pembilang dan penyebut (maks 100%).
    p.kehadiran = lewat ? Math.min(1, (hadirLewat.get(p.user_id) ?? 0) / lewat) : null;
    p.sesi_lewat = lewat;
    p.laporan_lengkap = lewat ? (verifLewat.get(p.user_id) ?? 0) / lewat : null;
    // K3: ketepatan hanya dari sesi yang dihadiri (yang absen tidak kena potongan dua kali).
    const denom = p.tepat_waktu + p.terlambat;
    p.ketepatan = denom ? p.tepat_waktu / denom : null;
    const bl = (best.get(p.user_id) ?? []).filter((b) => b.gmv_jam !== null).sort((a, b) => nz(b.idx ?? b.gmv_jam) - nz(a.idx ?? a.gmv_jam));
    p.sesi_terbaik = bl[0];
    p.sesi_terburuk = bl.length > 1 ? bl[bl.length - 1] : undefined;
    p.produk_terlaris = [...(productAcc.get(p.user_id) ?? new Map())]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, qty]) => ({ nama: prod.get(id)?.nama ?? id, qty }));
    p.sertifikat = raw.certifications.filter((c) => c.user_id === p.user_id && c.status !== "dicabut").length;
    p.artikel_dibaca = raw.acks.filter((c) => c.user_id === p.user_id).length;
  }
  return out;
}

/** Median tim per metrik untuk peran tertentu. */
export function teamMedian(stats: Map<string, PersonStats>, peran: "host" | "op") {
  const list = [...stats.values()].filter((p) => p.peran === peran);
  const keys = Object.keys(list[0] ?? {}).filter((k) => list.some((p) => typeof (p as unknown as Record<string, unknown>)[k] === "number"));
  return Object.fromEntries(keys.map((k) => [k, median(list.map((p) => (p as unknown as Record<string, number | null>)[k]))])) as Partial<Record<keyof PersonStats, number | null>>;
}

// ── Operasional, biaya, slot kosong, checklist, iklan ─────────────────────

export function operational(raw: Raw, rows: SessionRow[], f: Filters) {
  const now = new Date().toISOString();
  const past = rows.filter((x) => x.s.selesai_at < now && !["batal", "kosong"].includes(x.s.status) && x.asg.length);
  let tepat = 0, telat = 0, absen = 0;
  for (const x of past) for (const a of x.asg) {
    if (a.status === "hadir") tepat++;
    else if (a.status === "terlambat") telat++;
    else if (a.status === "tidak_hadir") absen++;
  }
  const verified = past.filter((x) => x.verified).length;
  const userIds = new Set(rows.flatMap((x) => x.asg.map((a) => a.user_id)));
  const izin = raw.leaves.filter((l) => l.status === "disetujui" && l.tgl_mulai <= f.to && (l.tgl_selesai || l.tgl_mulai) >= f.from && (!f.user || l.user_id === f.user) && (f.user || userIds.has(l.user_id) || !f.brand)).length;
  return {
    tepat_waktu: ratio(tepat, tepat + telat + absen),
    laporan_lengkap: ratio(verified, past.length),
    sesi_selesai: past.length,
    laporan_terverifikasi: verified,
    izin,
  };
}

export function emptySlots(raw: Raw, rows: SessionRow[], slotAvgAll = slotStats(raw)) {
  const list = rows
    .filter((x) => x.s.status !== "batal" && (x.hosts.length < (x.s.butuh_host ?? 1) || (Boolean(x.s.keputusan_slot_kosong) && x.hosts.length === 0)))
    .map((x) => {
      const jam = (new Date(x.s.selesai_at).getTime() - new Date(x.s.mulai_at).getTime()) / 3_600_000;
      const avg = slotAvgAll.get(slotKey(x.s))?.gmv_jam ?? null;
      return { x, jam, gmvHilang: avg !== null ? avg * jam : null };
    });
  const byKey = new Map<string, { brand: string; platform: string; n: number; jam: number; gmv: number }>();
  for (const e of list) {
    const k = `${e.x.s.brand_id}|${e.x.s.platform_id}`;
    const c = byKey.get(k) ?? { brand: e.x.s.brand_id, platform: e.x.s.platform_id, n: 0, jam: 0, gmv: 0 };
    c.n++;
    c.jam += e.jam;
    c.gmv += nz(e.gmvHilang);
    byKey.set(k, c);
  }
  return {
    list,
    total: list.length,
    jam: list.reduce((a, e) => a + e.jam, 0),
    gmvHilang: list.reduce((a, e) => a + nz(e.gmvHilang), 0),
    perBrandPlatform: [...byKey.values()].sort((a, b) => b.jam - a.jam),
  };
}

export function canSeeCost(u: SessionUser) {
  return !isOpOnly(u) && hasRole(u, "super_admin", "manager", "brand_approval", "finance");
}

/** Biaya live (fee dari payment_items terkait penugasan) dibanding GMV, per brand. Hanya untuk peran yang boleh. */
export function costs(u: SessionUser, raw: Raw, rows: SessionRow[]) {
  if (!canSeeCost(u)) return null;
  const sessionIds = new Set(rows.map((x) => x.s.id));
  const acc = new Map<string, { fee: number; gmv: number; jam: number }>();
  for (const it of raw.paymentItems) {
    if (it.batal || !it.assignment_id) continue;
    const a = raw.asgById.get(it.assignment_id);
    if (!a || !sessionIds.has(a.session_id)) continue;
    const s = raw.sessionById.get(a.session_id)!;
    const c = acc.get(s.brand_id) ?? { fee: 0, gmv: 0, jam: 0 };
    c.fee += nz(it.nominal);
    acc.set(s.brand_id, c);
  }
  for (const x of rows) {
    if (!x.verified) continue;
    const c = acc.get(x.s.brand_id) ?? { fee: 0, gmv: 0, jam: 0 };
    c.gmv += nz(x.r?.gmv);
    c.jam += x.m?.jam ?? 0;
    acc.set(x.s.brand_id, c);
  }
  const list = [...acc].map(([brand, c]) => ({ brand, nama: raw.L.brandName(brand), ...c, rasio: ratio(c.fee, c.gmv) }));
  const fee = list.reduce((a, c) => a + c.fee, 0);
  const gmv = list.reduce((a, c) => a + c.gmv, 0);
  return { list, fee, gmv, rasio: ratio(fee, gmv) };
}

export function checklistStats(raw: Raw, rows: SessionRow[]) {
  const now = new Date().toISOString();
  const past = rows.filter((x) => x.s.selesai_at < now && x.asg.length && !["batal", "kosong"].includes(x.s.status));
  const ids = new Set(past.map((x) => x.s.id));
  const lists = raw.checklists.filter((c) => ids.has(c.session_id) && c.jenis === "serah_terima");
  const lengkap = lists.filter((c) => c.status === "lengkap").length;
  const kendala = new Map<string, number>();
  for (const c of lists) {
    if (c.status !== "ada_kendala") continue;
    const item = (c.item ?? {}) as Record<string, boolean>;
    for (const [k, v] of Object.entries(item)) if (!v) kendala.set(k, (kendala.get(k) ?? 0) + 1);
  }
  return {
    persen_lengkap: ratio(lengkap, past.length),
    diisi: lists.length,
    sesi: past.length,
    kendala: [...kendala].sort((a, b) => b[1] - a[1]).slice(0, 8),
    catatan: lists.filter((c) => c.kendala).slice(-8).reverse().map((c) => ({ session_id: c.session_id, kendala: c.kendala })),
  };
}

export function adsVsOrganic(rows: SessionRow[]) {
  const v = rows.filter((x) => x.verified && x.r);
  const ads = v.filter((x) => nz(x.r!.biaya_iklan) > 0);
  const org = v.filter((x) => nz(x.r!.biaya_iklan) === 0);
  const sum = (xs: SessionRow[], k: "gmv" | "biaya_iklan") => xs.reduce((a, x) => a + nz(x.r![k]), 0);
  return {
    iklan: { sesi: ads.length, gmv: sum(ads, "gmv"), biaya: sum(ads, "biaya_iklan") },
    organik: { sesi: org.length, gmv: sum(org, "gmv") },
    roas: ratio(sum(ads, "gmv"), sum(ads, "biaya_iklan")),
  };
}

export function campaignCompare(rows: SessionRow[], L: Lookups) {
  const v = rows.filter((x) => x.verified && x.r);
  const groups = new Map<string, { gmv: number; jam: number; n: number }>();
  for (const x of v) {
    const k = x.s.campaign_id || "";
    const c = groups.get(k) ?? { gmv: 0, jam: 0, n: 0 };
    c.gmv += nz(x.r!.gmv);
    c.jam += x.m?.jam ?? 0;
    c.n++;
    groups.set(k, c);
  }
  void L;
  return [...groups].map(([k, c]) => ({ campaign_id: k, gmv_jam: ratio(c.gmv, c.jam), gmv: c.gmv, sesi: c.n }));
}

// ── Leaderboard ───────────────────────────────────────────────────────────

export type LeaderRow = {
  user_id: string;
  nama: string;
  peran: "host" | "op";
  skor: number;
  peringkat: number;
  memenuhi: boolean;
  komponen: Record<string, number | null>;
  /** Nilai mentah per komponen: % terhadap rata-rata platform (indeks) atau persentase. */
  nilai?: Record<string, number | null>;
  badges: string[];
  jam_live: number;
  sesi: number;
  /** H3: jumlah sesi multi-host yang angkanya estimasi (dibagi sesuai jam). */
  estimasi?: number;
  /** Dari sesi estimasi, yang dibagi rata sementara (tanpa porsi jam/absen) dan perlu dicek koordinator. */
  bagiRata?: number;
  /** Rincian kinerja & kedisiplinan (poin 12), dari personStats yang sama dengan dashboard. */
  info?: LeaderInfo;
};

export type LeaderInfo = {
  jam_hadir: number;
  sesi_terverifikasi: number;
  gmv: number;
  gmv_jam: number | null;
  gmv_sesi: number | null;
  ctr: number | null;
  co_rate: number | null;
  atv: number | null;
  kehadiran: number | null;
  terlambat: number;
  tidak_hadir: number;
  laporan_tepat: number | null;
};

/** Label komponen skor; komponen tambahan berbobot 0 secara bawaan sehingga skor lama tidak berubah. */
export const LEADER_COMP_LABEL: Record<string, string> = {
  gmv_jam: "GMV/jam", gpm: "GPM", konversi: "Konversi", kehadiran: "Ketepatan waktu",
  kehadiran_jadwal: "Kehadiran", qc: "QC", laporan_lengkap: "Sesi berlaporan terverifikasi",
  laporan_tepat: "Laporan tepat waktu", lolos_verifikasi: "Lolos tanpa dikembalikan", checklist: "Serah terima lengkap",
};

export type LeaderWeights = { host: Record<string, number>; op: Record<string, number> };

function leaderInfo(p: PersonStats): LeaderInfo {
  return {
    jam_hadir: p.menit_aktual / 60, sesi_terverifikasi: p.sesi_terverifikasi, gmv: p.gmv, gmv_jam: p.gmv_jam, gmv_sesi: p.gmv_sesi,
    ctr: p.ctr, co_rate: p.co_rate, atv: p.aov, kehadiran: p.kehadiran, terlambat: p.terlambat, tidak_hadir: p.tidak_hadir,
    laporan_tepat: p.laporan_diisi ? p.laporan_tepat / p.laporan_diisi : null,
  };
}

function monthRange(bulan: string) {
  const [y, m] = bulan.split("-").map(Number);
  const from = `${bulan}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${bulan}-${String(last).padStart(2, "0")}` };
}

export function prevMonth(bulan: string) {
  const [y, m] = bulan.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

function parseWeights(json: string, fallback: Record<string, number>) {
  try {
    const w = JSON.parse(json) as Record<string, number>;
    // Bobot tersimpan berlaku apa adanya; komponen yang tidak disebut = 0 (total tetap 100).
    return { ...Object.fromEntries(Object.keys(fallback).map((k) => [k, 0])), ...w };
  } catch {
    return fallback;
  }
}

export type LeaderOpts = { /** L4: hanya sesi reguler (tanpa Payday dan Twindate). */ reguler?: boolean };

/** L9: poin indeks = bobot × (nilai host / rata-rata platform) / 2, maksimal sebesar bobot. */
export const poinIndeks = (bobot: number, rasio: number | null) => (rasio === null ? 0 : Math.min(bobot, (bobot * rasio) / 2));
/** L9: poin ketepatan, kehadiran, QC = bobot × persentase (0–1). */
export const poinPersen = (bobot: number, persen: number | null) => (persen === null ? 0 : bobot * persen);

/** Komponen host yang dihitung dari perbandingan terhadap rata-rata platform (L8–L9). */
export const LEADER_INDEKS = ["gmv_jam", "gpm", "konversi"] as const;

/**
 * Leaderboard bulanan. Seluruh orang dalam lingkup brand (bukan hanya user) — dipakai juga untuk posisi host/OP sendiri.
 *
 * Skor host (Spesifikasi L1, L7–L9, K1–K3):
 * - Semua sesi dan platform dalam satu leaderboard.
 * - GMV/jam, GPM (GMV / penonton × 1.000), dan konversi (pesanan / penonton) dibandingkan dulu dengan
 *   rata-rata platformnya, lalu digabung tertimbang jam live per platform.
 * - Poin indeks = bobot × (nilai host / rata-rata platform) / 2, maksimal sebesar bobot
 *   (sama dengan rata-rata = setengah bobot).
 * - Poin ketepatan, kehadiran, laporan lengkap = bobot × persentase.
 * - QC belum ada datanya: bobotnya tidak dihitung dan skor dinormalkan ke 100.
 */
export async function leaderboard(
  bulan: string,
  brandId: string,
  raw?: Raw,
  opts: LeaderOpts = {},
): Promise<{ host: LeaderRow[]; op: LeaderRow[]; weights: LeaderWeights; data: ReturnType<typeof dataCompleteness>; sesi: { total: number; event: number; dihitung: number } }> {
  raw ??= await loadRaw();
  const settings = await getSettings();
  const { from, to } = monthRange(bulan);
  const all: SessionUser = { id: "system", nama: "system", roles: ["super_admin"], brandIds: "all" };
  const f: Filters = { from, to, brand: brandId, platform: "", user: "", hari: "", jam: "", kampanye: "" };
  const avg = slotStats(raw, from, to);
  const rowsAll = sessionRows(all, raw, f, avg);
  const rows = opts.reguler ? rowsAll.filter((x) => !x.event) : rowsAll;
  const nyata = (x: SessionRow) => !["batal", "kosong"].includes(x.s.status);
  const sesiInfo = { total: rowsAll.filter(nyata).length, event: rowsAll.filter((x) => nyata(x) && x.event).length, dihitung: rows.filter(nyata).length };
  const stats = personStats(raw, rows, f, avg);
  // Bobot lama bawaan (sebelum spesifikasi 30 Des 2026) dianggap belum diatur: pakai bobot baru.
  const bobotHost = settings.bobot_leaderboard_host.replace(/\s/g, "") === '{"gmv_jam":40,"gpm":20,"konversi":15,"kehadiran":15,"qc":10}' ? "" : settings.bobot_leaderboard_host;
  const wh = parseWeights(bobotHost, { gmv_jam: 40, gpm: 20, konversi: 15, kehadiran: 10, kehadiran_jadwal: 5, qc: 10, laporan_lengkap: 0 });
  const wo = parseWeights(settings.bobot_leaderboard_op, { laporan_tepat: 25, lolos_verifikasi: 25, checklist: 20, kehadiran: 15, gmv_jam: 15 });
  const minJam = Number(settings.leaderboard_min_jam_host);
  const minSesi = Number(settings.leaderboard_min_sesi_op);

  // L8: rata-rata per platform dari sesi terverifikasi (per sesi, bukan per host, supaya tidak dobel).
  const platAcc = new Map<string, { gmv: number; jam: number; views: number; pesanan: number }>();
  for (const x of rows) {
    if (!x.verified || !x.r || !x.m || !x.hosts.length) continue;
    const c = platAcc.get(x.s.platform_id) ?? { gmv: 0, jam: 0, views: 0, pesanan: 0 };
    c.gmv += nz(x.r.gmv);
    c.jam += x.m.jam;
    c.views += nz(x.r.views);
    c.pesanan += nz(x.r.pesanan);
    platAcc.set(x.s.platform_id, c);
  }
  const nilaiOf = (v: { gmv: number; jam: number; views: number; pesanan: number }, key: (typeof LEADER_INDEKS)[number]) =>
    key === "gmv_jam" ? ratio(v.gmv, v.jam) : key === "gpm" ? (v.views ? (v.gmv / v.views) * 1000 : null) : ratio(v.pesanan, v.views);
  const rasio = (p: PersonStats, key: (typeof LEADER_INDEKS)[number]) => {
    let sum = 0, w = 0;
    for (const [pid, v] of Object.entries(p.per_platform)) {
      const val = nilaiOf(v, key);
      const base = platAcc.get(pid) ? nilaiOf(platAcc.get(pid)!, key) : null;
      if (val === null || !base || !v.jam) continue;
      sum += v.jam * (val / base);
      w += v.jam;
    }
    return w ? sum / w : null;
  };

  const score = (comp: Record<string, number | null>, w: Record<string, number>) => {
    let s = 0, tw = 0;
    for (const [k, wk] of Object.entries(w)) {
      if (!wk) continue;
      tw += wk;
      s += nz(comp[k]) * wk;
    }
    return tw ? s / tw : 0;
  };

  const host: LeaderRow[] = [];
  const op: LeaderRow[] = [];
  for (const p of stats.values()) {
    if (p.peran === "host") {
      const r = { gmv_jam: rasio(p, "gmv_jam"), gpm: rasio(p, "gpm"), konversi: rasio(p, "konversi") };
      const persen = { kehadiran: p.ketepatan, kehadiran_jadwal: p.kehadiran, laporan_lengkap: p.laporan_lengkap };
      // nilai: % terhadap rata-rata platform (100 = rata-rata) atau persentase; komponen: poin skor.
      const nilai: Record<string, number | null> = {
        ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === null ? null : v * 100])),
        ...Object.fromEntries(Object.entries(persen).map(([k, v]) => [k, v === null ? null : v * 100])),
        qc: null,
      };
      const komponen: Record<string, number | null> = {};
      for (const k of LEADER_INDEKS) komponen[k] = poinIndeks(wh[k] || 0, r[k]);
      for (const [k, v] of Object.entries(persen)) komponen[k] = poinPersen(wh[k] || 0, v);
      komponen.qc = null;
      // L2: komponen tanpa data (mis. Shopee tanpa penonton → GPM/konversi kosong) tidak ikut; skor dinormalkan ke 100.
      for (const k of [...LEADER_INDEKS, ...Object.keys(persen)] as string[]) if (nilai[k] === null) komponen[k] = null;
      const bobotHost = [...LEADER_INDEKS, ...Object.keys(persen)].reduce((a, k) => a + (nilai[k] === null ? 0 : wh[k] || 0), 0);
      const total = Object.entries(komponen).reduce((a, [, v]) => a + nz(v), 0);
      host.push({ user_id: p.user_id, nama: p.nama, peran: "host", skor: bobotHost ? (total / bobotHost) * 100 : 0, peringkat: 0, memenuhi: p.jam_live >= minJam, komponen, nilai, badges: [], jam_live: p.jam_live, sesi: p.sesi, estimasi: p.sesi_estimasi, bagiRata: p.sesi_bagi_rata, info: leaderInfo(p) });
    } else {
      const comp = {
        laporan_tepat: p.laporan_diisi ? (p.laporan_tepat / p.laporan_diisi) * 100 : null,
        lolos_verifikasi: p.laporan_diisi ? (p.laporan_lolos / p.laporan_diisi) * 100 : null,
        checklist: p.checklist_wajib ? (p.checklist_lengkap / p.checklist_wajib) * 100 : null,
        kehadiran: p.ketepatan !== null ? p.ketepatan * 100 : null,
        gmv_jam: p.idx_gmv_jam,
      };
      op.push({ user_id: p.user_id, nama: p.nama, peran: "op", skor: score(comp, wo), peringkat: 0, memenuhi: p.sesi >= minSesi, komponen: comp, nilai: comp, badges: [], jam_live: p.jam_live, sesi: p.sesi, info: leaderInfo(p) });
    }
  }
  const rank = (list: LeaderRow[]) => {
    list.sort((a, b) => Number(b.memenuhi) - Number(a.memenuhi) || b.skor - a.skor);
    let i = 0;
    for (const r of list) r.peringkat = r.memenuhi ? ++i : 0;
  };
  rank(host);
  rank(op);
  const eligible = host.filter((h) => h.memenuhi);
  const topGmv = [...eligible].sort((a, b) => nz(b.nilai?.gmv_jam) - nz(a.nilai?.gmv_jam))[0];
  if (topGmv && nz(topGmv.nilai?.gmv_jam) > 0) topGmv.badges.push("Top GMV/jam");
  const topTime = [...eligible, ...op.filter((o) => o.memenuhi)].sort((a, b) => nz(b.nilai?.kehadiran) - nz(a.nilai?.kehadiran))[0];
  if (topTime && nz(topTime.nilai?.kehadiran) > 0) topTime.badges.push("Paling Tepat Waktu");
  const tw = (w: Record<string, number>) => Object.values(w).reduce((a, b) => a + (b || 0), 0) || 1;
  const shown = (w: Record<string, number>) => Object.fromEntries(Object.entries(w).filter(([, v]) => v).map(([k, v]) => [k, (v / tw(w)) * 100]));
  const weightsShown: LeaderWeights = { host: Object.fromEntries(Object.entries(wh).filter(([, v]) => v)), op: shown(wo) };
  return { host, op, weights: weightsShown, data: dataCompleteness(rows), sesi: sesiInfo };
}

/** Rising Star: kenaikan skor terbesar dibanding bulan sebelumnya. */
export async function leaderboardWithRising(bulan: string, brandId: string, opts: LeaderOpts = {}) {
  const raw = await loadRaw();
  const cur = await leaderboard(bulan, brandId, raw, opts);
  const prev = await leaderboard(prevMonth(bulan), brandId, raw, opts);
  for (const kind of ["host", "op"] as const) {
    const pm = new Map(prev[kind].filter((p) => p.memenuhi).map((p) => [p.user_id, p.skor]));
    const rising = cur[kind]
      .filter((c) => c.memenuhi && pm.has(c.user_id))
      .map((c) => ({ c, d: c.skor - (pm.get(c.user_id) ?? 0) }))
      .sort((a, b) => b.d - a.d)[0];
    if (rising && rising.d > 0) rising.c.badges.push("Rising Star");
  }
  return cur;
}

export function canFreeze(u: SessionUser) {
  return hasRole(u, "super_admin", "manager");
}

export function viewMode(u: SessionUser): "manager" | "personal" {
  return isManagerial(u) ? "manager" : isHostOrOp(u) ? "personal" : "manager";
}
