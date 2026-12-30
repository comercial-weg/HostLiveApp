import "server-only";
import { all, where, Row } from "../db";
import { getSettings, SettingKey } from "../settings";
import { addDays, fmtDate, mondayOf } from "../time";
import { loadLookups, workerKind } from "./common";
import type { Lookups } from "./common";
import { isActiveAssignment } from "./schedule";
import { notify, usersWithRole } from "../notify";

/**
 * Spesifikasi 30 Des 2026 B1–B4 dan Brief ROAS bagian 3: estimasi lembur host karyawan.
 * - Jam dihitung dari absen masuk–pulang tiap sesi (per menit, tanpa pembulatan).
 * - Minggu = Senin–Minggu. Jam di atas batas brand (Heylocal/Heymale 35, Boonaboo 30) = lembur.
 * - Host multi-brand memakai batas brand utamanya: brand dengan jam terbanyak minggu itu.
 * - Semua jam di hari libur nasional = lembur dan tidak masuk hitungan batas mingguan
 *   (satu jam hanya dihitung lembur sekali).
 * - Hanya estimasi biaya (ROAS) dan pengingat; pengajuan/pembayaran tetap lewat Talenta.
 */

export type LemburSettings = { batasBrand: Record<string, number>; batasDefault: number; libur: Set<string>; tarif: number };

export function lemburSettings(s: Record<SettingKey, string>): LemburSettings {
  let batasBrand: Record<string, number> = {};
  let libur: string[] = [];
  try {
    batasBrand = Object.fromEntries(Object.entries(JSON.parse(s.batas_lembur_brand || "{}") as Record<string, number>).map(([k, v]) => [k.trim().toLowerCase(), Number(v)]));
  } catch {}
  try {
    libur = JSON.parse(s.libur_nasional || "[]");
  } catch {}
  return { batasBrand, batasDefault: Number(s.batas_lembur_default) || 35, libur: new Set(libur), tarif: Number(s.tarif_lembur_estimasi) || 0 };
}

export function batasLembur(brandName: string, st: LemburSettings) {
  return st.batasBrand[brandName.trim().toLowerCase()] ?? st.batasDefault;
}

export type SesiAbsen = { brand_id: string; tanggal: string; menit: number };

export type LemburMinggu = {
  user_id: string;
  monday: string;
  menitReguler: number; // di luar hari libur
  menitLibur: number;
  brandUtama: string;
  batasJam: number;
  menitLebih: number; // di atas batas
  menitLembur: number; // menitLebih + menitLibur
  rupiah: number;
  perBrand: Map<string, number>; // menit lembur dibagi ke brand sesuai porsi jam
  hariLibur: string[];
};

/** Hitung lembur satu orang dalam satu minggu dari daftar sesi yang dihadiri. */
export function hitungLemburMinggu(userId: string, monday: string, sesi: SesiAbsen[], L: Pick<Lookups, "brandName">, st: LemburSettings): LemburMinggu {
  const perBrandReg = new Map<string, number>();
  const perBrandLibur = new Map<string, number>();
  const hariLibur = new Set<string>();
  let menitReguler = 0;
  let menitLibur = 0;
  for (const x of sesi) {
    if (st.libur.has(x.tanggal)) {
      menitLibur += x.menit;
      hariLibur.add(x.tanggal);
      perBrandLibur.set(x.brand_id, (perBrandLibur.get(x.brand_id) ?? 0) + x.menit);
    } else {
      menitReguler += x.menit;
      perBrandReg.set(x.brand_id, (perBrandReg.get(x.brand_id) ?? 0) + x.menit);
    }
  }
  const brandUtama = [...perBrandReg.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
  const batasJam = brandUtama ? batasLembur(L.brandName(brandUtama), st) : st.batasDefault;
  const menitLebih = Math.max(0, menitReguler - batasJam * 60);
  const menitLembur = menitLebih + menitLibur;
  const perBrand = new Map<string, number>();
  if (menitLebih > 0) for (const [b, m] of perBrandReg) perBrand.set(b, (menitLebih * m) / menitReguler);
  for (const [b, m] of perBrandLibur) perBrand.set(b, (perBrand.get(b) ?? 0) + m);
  return {
    user_id: userId, monday, menitReguler, menitLibur, brandUtama, batasJam, menitLebih, menitLembur,
    rupiah: Math.round((menitLembur / 60) * st.tarif), perBrand, hariLibur: [...hariLibur].sort(),
  };
}

/** Menit hadir aktual satu penugasan dari absen masuk–pulang aktif (bukan yang ditolak). */
export function menitHadir(logs: Row<"attendance_logs">[]): number | null {
  const masuk = logs.find((l) => l.aktif && l.jenis === "masuk" && l.status !== "ditolak");
  const pulang = logs.find((l) => l.aktif && l.jenis === "pulang" && l.status !== "ditolak");
  if (!masuk?.waktu_server || !pulang?.waktu_server) return null;
  return Math.max(0, Math.round((new Date(pulang.waktu_server).getTime() - new Date(masuk.waktu_server).getTime()) / 60_000));
}

export type LemburData = {
  L: Lookups;
  sessions: Row<"live_sessions">[];
  assignments: Row<"session_assignments">[];
  logs: Row<"attendance_logs">[];
  st: LemburSettings;
};

export async function loadLemburData(): Promise<LemburData> {
  const [L, sessions, assignments, logs, settings] = await Promise.all([loadLookups(), all("live_sessions"), all("session_assignments"), all("attendance_logs"), getSettings()]);
  return { L, sessions, assignments, logs, st: lemburSettings(settings) };
}

/** Lembur semua host karyawan per minggu untuk minggu-minggu yang menyentuh [dari, sampai]. */
export function lemburRange(d: LemburData, dari: string, sampai: string, filter?: (s: Row<"live_sessions">) => boolean): LemburMinggu[] {
  const sMap = new Map(d.sessions.map((s) => [s.id, s]));
  const logsBy = new Map<string, Row<"attendance_logs">[]>();
  for (const l of d.logs) logsBy.set(l.assignment_id, [...(logsBy.get(l.assignment_id) ?? []), l]);
  const start = mondayOf(dari);
  const end = addDays(mondayOf(sampai), 6);
  const groups = new Map<string, SesiAbsen[]>();
  for (const a of d.assignments) {
    if (a.peran !== "host" || !isActiveAssignment(a)) continue;
    const s = sMap.get(a.session_id);
    if (!s || s.status === "batal" || s.tanggal < start || s.tanggal > end) continue;
    if (filter && !filter(s)) continue;
    const kind = workerKind(a.user_id, d.L, "host");
    if (kind.status_kerja !== "inhouse") continue;
    const m = menitHadir(logsBy.get(a.id) ?? []);
    if (!m) continue;
    const k = `${a.user_id}|${mondayOf(s.tanggal)}`;
    groups.set(k, [...(groups.get(k) ?? []), { brand_id: s.brand_id, tanggal: s.tanggal, menit: m }]);
  }
  return [...groups.entries()].map(([k, sesi]) => {
    const [userId, monday] = k.split("|");
    return hitungLemburMinggu(userId, monday, sesi, d.L, d.st);
  });
}

/**
 * B4: setelah absen pulang, ingatkan host karyawan (dan Koordinator) untuk mengisi
 * Talenta bila jam mingguannya melewati batas atau ia masuk di hari libur nasional.
 * Satu pengingat per orang per minggu per alasan.
 */
export async function ingatkanTalenta(userId: string, tanggal: string) {
  const d = await loadLemburData();
  if (workerKind(userId, d.L, "host").status_kerja !== "inhouse") return;
  const monday = mondayOf(tanggal);
  const w = lemburRange(d, monday, monday).find((x) => x.user_id === userId && x.monday === monday);
  if (!w || w.menitLembur <= 0) return;
  const reasons: { key: string; teks: string }[] = [];
  if (w.menitLebih > 0) reasons.push({ key: `lebih|${monday}`, teks: `jam live Anda minggu ${fmtDate(monday)} sudah ${fmtJam(w.menitReguler)} jam, melewati batas ${w.batasJam} jam` });
  for (const h of w.hariLibur) reasons.push({ key: `libur|${h}`, teks: `Anda live di hari libur nasional ${fmtDate(h)}` });
  const sent = await where("notifications", (n) => n.user_id === userId && n.template_kode === "pengingat_talenta");
  const done = new Set(sent.map((n) => (n.payload as { kunci?: string } | undefined)?.kunci ?? n.link));
  const baru = reasons.filter((r) => !done.has(r.key) && !done.has(`/saya/fee#talenta-${r.key}`));
  if (!baru.length) return;
  for (const r of baru) {
    await notify([userId], "pengingat_talenta", { detail: r.teks }, { link: `/saya/fee#talenta-${r.key}`, external: true });
  }
  await notify(await usersWithRole("koordinator"), "talenta_koordinator", { host: d.L.userName(userId), detail: baru.map((r) => r.teks.replace(/^jam live Anda/, "jam live").replace(/^Anda /, "")).join("; ") }, { link: "/pembayaran#talenta", external: false });
}

export const fmtJam = (menit: number) => (Math.round((menit / 60) * 100) / 100).toLocaleString("id-ID");
