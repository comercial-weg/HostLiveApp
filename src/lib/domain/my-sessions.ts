import "server-only";
import { all } from "../db";
import type { Row } from "../db";
import { getSettings } from "../settings";
import { loadLookups } from "./common";
import { isActiveAssignment } from "./schedule";
import { sessionPhase, type SessionPhase } from "./session-status";
import { addDays, fmtRange, todayWib } from "../time";

export type MySession = {
  a: Row<"session_assignments">;
  s: Row<"live_sessions">;
  phase: SessionPhase;
  masuk?: Row<"attendance_logs">;
  pulang?: Row<"attendance_logs">;
  report?: Row<"live_reports">;
  checklist?: Row<"prelive_checklists">;
  canIn: boolean;
  canOut: boolean;
  reportOk: boolean;
  nomor: number;
  /** Pasangan tugas di sesi yang sama (nama + peran). */
  partners: { id: string; nama: string; peran: string }[];
  info: { nama: string; peran: string; sesi: string; studio: string; koordinat: string };
};

/**
 * Sesi milik satu Host/OP dalam rentang tanggal, dengan tahap, hak absen, dan
 * pasangan tugasnya. Dipakai Hari Saya, Sesi & Absen, dan layar live supaya
 * aturan absen hanya ditulis sekali.
 */
export async function loadMySessions(userId: string, opts: { from?: string; to?: string; publishedOnly?: boolean; now?: Date } = {}) {
  const [L, sessions, assignments, logs, reports, checklists, st, weeks] = await Promise.all([
    loadLookups(), all("live_sessions"), all("session_assignments"), all("attendance_logs"),
    all("live_reports"), all("prelive_checklists"), getSettings(), all("schedule_weeks"),
  ]);
  const today = todayWib();
  const from = opts.from ?? addDays(today, -1);
  const to = opts.to ?? addDays(today, 2);
  const nowD = opts.now ?? new Date();
  const now = nowD.getTime();
  const published = new Set(weeks.filter((w) => w.status === "terbit").map((w) => w.id));
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const bukaMenit = Number(st.checkin_buka_menit) || 30;
  const tutup = Number(st.auto_tutup_checkout_menit) || 60;
  const active = assignments.filter(isActiveAssignment);
  const list: MySession[] = [];
  for (const a of active) {
    if (a.user_id !== userId) continue;
    const s = sMap.get(a.session_id);
    if (!s || s.status === "batal" || s.tanggal < from || s.tanggal > to) continue;
    if ((opts.publishedOnly ?? true) && !published.has(s.week_id)) continue;
    const myLogs = logs.filter((l) => l.assignment_id === a.id && l.aktif);
    const masuk = myLogs.find((l) => l.jenis === "masuk");
    const pulang = myLogs.find((l) => l.jenis === "pulang");
    const report = reports.find((r) => r.session_id === s.id);
    const checklist = checklists.find((c) => c.session_id === s.id && c.jenis !== "serah_terima");
    const start = new Date(s.mulai_at).getTime();
    const end = new Date(s.selesai_at).getTime();
    const canIn = !masuk && now >= start - bukaMenit * 60_000 && now <= end;
    const reportOk = !!report && (["diajukan", "diverifikasi"].includes(report.status) || ((s.butuh_op ?? 0) > 0 && report.status === "draf"));
    const canOut = !!masuk && !pulang && now <= end + tutup * 60_000;
    const sameDay = sessions.filter((x) => x.tanggal === s.tanggal && x.brand_id === s.brand_id && x.platform_id === s.platform_id && x.status !== "batal").sort((x, y) => x.mulai_at.localeCompare(y.mulai_at));
    const nomor = sameDay.findIndex((x) => x.id === s.id) + 1;
    const studio = L.studio.get(s.studio_id);
    const partners = active
      .filter((x) => x.session_id === s.id && x.user_id !== userId)
      .map((x) => ({ id: x.user_id, nama: L.userName(x.user_id), peran: x.peran }));
    list.push({
      a, s, masuk, pulang, report, checklist, canIn, canOut, reportOk, nomor, partners,
      phase: sessionPhase({ session: s, logs: myLogs, report, now: nowD, bukaMenit }),
      info: {
        nama: L.userName(userId),
        peran: a.peran.toUpperCase(),
        sesi: `${L.brandName(s.brand_id)} · ${L.platformName(s.platform_id)} · Sesi ${nomor} ${fmtRange(s.mulai_at, s.selesai_at)}`,
        studio: studio ? studio.nama : "-",
        koordinat: studio?.lat != null && studio?.lng != null ? `${studio.lat}, ${studio.lng}` : "",
      },
    });
  }
  list.sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));
  return { list, L, settings: st, bukaMenit, tutup, today };
}

/** Sesi yang paling relevan sekarang: yang sedang berjalan, lalu yang berikutnya. */
export function currentOrNext(list: MySession[], now = new Date()) {
  const t = now.getTime();
  const open = list.find((m) => m.masuk && !m.pulang && (m.canOut || new Date(m.s.selesai_at).getTime() > t));
  if (open) return open;
  return list.find((m) => new Date(m.s.selesai_at).getTime() > t && !m.pulang);
}
