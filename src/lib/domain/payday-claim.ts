import "server-only";
import { Actor, RuleError, all } from "../db";
import type { Row } from "../db";
import { SessionUser } from "../rbac";
import { addDays, todayWib } from "../time";
import { getSettings } from "../settings";
import { loadLookups } from "./common";
import { createAdjustment, parseAlasan } from "./adjustment";
import { isActiveAssignment } from "./schedule";

/**
 * Spesifikasi 30 Des 2026 B5–B6 (menggantikan revisi poin 15):
 * - Hanya host karyawan (host in-house). Freelance tidak mendapat dan menunya tidak tampil.
 * - Saat Payday dan Twindate host mengajukan uang transport + makan (bawaan Rp50.000 + Rp25.000,
 *   diatur di Pengaturan) lewat Host Live; formatnya seperti pengajuan lain.
 * - Satu pengajuan per host per tanggal; pengajuan kedua di tanggal yang sama ditolak.
 * - Lembur karyawan tidak diajukan di sini, melainkan di Talenta (B2).
 * Pengajuan disimpan sebagai catatan manual jenis transport_payday, jadi alur diajukan →
 * disetujui/ditolak, log audit, dan masuknya ke hitungan bayar sama dengan catatan manual lain.
 */
export const KLAIM_HARI = 45;
const CAMPAIGN_JENIS = new Set(["payday", "double_date"]);

export function canClaimPayday(L: Awaited<ReturnType<typeof loadLookups>>, userId: string) {
  return L.rolesOf(userId).includes("host_inhouse");
}

export type ClaimDay = {
  tanggal: string;
  campaign?: Row<"campaigns">;
  sesi: { a: Row<"session_assignments">; s: Row<"live_sessions"> }[];
  claims: Row<"adjustments">[];
  aktif?: Row<"adjustments">; // pengajuan yang masih berlaku (bukan ditolak/dibatalkan)
};

export function nominalTransport(settings: Record<string, string>) {
  const transport = Number(settings.transport_payday_rupiah) || 0;
  const makan = Number(settings.makan_payday_rupiah) || 0;
  return { transport, makan, total: transport + makan };
}

/** Tanggal Payday/Twindate yang sudah dijalani host (sesi selesai) dalam KLAIM_HARI terakhir. */
export async function paydayDays(userId: string, now = new Date()): Promise<ClaimDay[]> {
  const [sessions, assignments, campaigns, adjustments] = await Promise.all([all("live_sessions"), all("session_assignments"), all("campaigns"), all("adjustments")]);
  const from = addDays(todayWib(), -KLAIM_HARI);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const days = new Map<string, ClaimDay>();
  for (const a of assignments) {
    if (a.user_id !== userId || a.peran !== "host" || !isActiveAssignment(a)) continue;
    const s = sMap.get(a.session_id);
    if (!s || s.status === "batal" || s.tanggal < from || new Date(s.selesai_at).getTime() > now.getTime()) continue;
    const campaign = campaigns.find((c) => c.id === s.campaign_id && CAMPAIGN_JENIS.has(c.jenis)) ?? campaigns.find((c) => CAMPAIGN_JENIS.has(c.jenis) && c.tgl_mulai <= s.tanggal && s.tanggal <= c.tgl_selesai);
    if (!campaign) continue;
    const d = days.get(s.tanggal) ?? { tanggal: s.tanggal, campaign, sesi: [], claims: [] };
    d.sesi.push({ a, s });
    days.set(s.tanggal, d);
  }
  const aMap = new Map(assignments.map((a) => [a.id, a]));
  const mine = adjustments.filter((x) => x.user_id === userId && x.jenis === "transport_payday" && !x.membatalkan_id);
  for (const d of days.values()) {
    d.sesi.sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));
    d.claims = mine.filter((x) => tanggalKlaim(x, sMap, aMap) === d.tanggal);
    d.aktif = d.claims.find((c) => c.status !== "ditolak" && c.status !== "dibatalkan");
  }
  return [...days.values()].sort((x, y) => y.tanggal.localeCompare(x.tanggal));
}

function tanggalKlaim(x: Row<"adjustments">, sMap: Map<string, Row<"live_sessions">>, aMap: Map<string, Row<"session_assignments">>) {
  const t = parseAlasan(x.alasan).data.tanggal;
  if (t) return t;
  const a = aMap.get(x.assignment_id);
  return a ? sMap.get(a.session_id)?.tanggal : undefined;
}

export async function submitPaydayClaim(u: SessionUser, input: { tanggal: string; alasan: string }, actor: Actor) {
  const [L, settings] = await Promise.all([loadLookups(), getSettings()]);
  if (!canClaimPayday(L, u.id)) throw new RuleError("Pengajuan transport dan makan Payday/Twindate hanya untuk host karyawan");
  const day = (await paydayDays(u.id)).find((d) => d.tanggal === input.tanggal);
  if (!day) throw new RuleError(`Tanggal ${input.tanggal} bukan tanggal Payday/Twindate yang sudah Anda jalani dalam ${KLAIM_HARI} hari terakhir`);
  if (day.aktif) throw new RuleError(`Anda sudah mengajukan transport dan makan untuk tanggal ini (${day.aktif.nomor}). Satu pengajuan per tanggal.`);
  const n = nominalTransport(settings);
  if (!n.total) throw new RuleError("Nominal transport dan makan belum diatur; hubungi Koordinator");
  return createAdjustment(u, {
    jenis: "transport_payday", user_id: u.id, assignment_id: day.sesi[0].a.id, nilai_rupiah: n.total,
    alasan: input.alasan.trim() || `Transport ${n.transport} + makan ${n.makan} ${day.campaign?.nama ?? "Payday/Twindate"}`,
    data: { tanggal: day.tanggal, transport: n.transport, makan: n.makan },
  }, actor);
}
