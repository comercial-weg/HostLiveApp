import "server-only";
import { Actor, RuleError, all } from "../db";
import type { Row } from "../db";
import { SessionUser } from "../rbac";
import { addDays, todayWib, wibParts } from "../time";
import { loadLookups, workerKind } from "./common";
import { createAdjustment } from "./adjustment";
import { isActiveAssignment } from "./schedule";
import { loadCtx, pickRate, tierAt } from "./payment";

/**
 * Revisi poin 15: pengajuan lembur dan transport untuk sesi Payday/midnight
 * sale, diajukan Host in-house dan OP dari akunnya sendiri. Pengajuan disimpan
 * sebagai catatan manual (jenis lembur_payday / transport_payday), jadi alur
 * diajukan → disetujui/ditolak, log audit, dan masuknya ke hitungan fee sama
 * dengan catatan manual lain.
 */
export const KLAIM_HARI = 45;
const CAMPAIGN_JENIS = new Set(["payday", "double_date"]);

export function canClaimPayday(L: Awaited<ReturnType<typeof loadLookups>>, userId: string) {
  const roles = L.rolesOf(userId);
  return roles.includes("host_inhouse") || roles.some((r) => r.startsWith("op_"));
}

export function isMidnight(s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at" | "tanggal">) {
  const h = Number(wibParts(s.mulai_at).time.slice(0, 2));
  return h >= 22 || h < 4 || wibParts(s.selesai_at).date > s.tanggal;
}

export type ClaimRow = {
  a: Row<"session_assignments">;
  s: Row<"live_sessions">;
  campaign?: Row<"campaigns">;
  midnight: boolean;
  lemburRate?: Row<"rate_cards">;
  transportRate?: Row<"rate_cards">;
  transportAuto: boolean;
  claims: Row<"adjustments">[];
};

export async function paydaySessions(userId: string, now = new Date()): Promise<ClaimRow[]> {
  const [L, sessions, assignments, campaigns, adjustments, ctx] = await Promise.all([
    loadLookups(), all("live_sessions"), all("session_assignments"), all("campaigns"), all("adjustments"), loadCtx(),
  ]);
  const from = addDays(todayWib(), -KLAIM_HARI);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const rows: ClaimRow[] = [];
  for (const a of assignments) {
    if (a.user_id !== userId || !isActiveAssignment(a)) continue;
    const s = sMap.get(a.session_id);
    if (!s || s.status === "batal" || s.tanggal < from || new Date(s.selesai_at).getTime() > now.getTime()) continue;
    const campaign = campaigns.find((c) => c.id === s.campaign_id) ?? campaigns.find((c) => CAMPAIGN_JENIS.has(c.jenis) && c.tgl_mulai <= s.tanggal && s.tanggal <= c.tgl_selesai);
    const payday = !!campaign && CAMPAIGN_JENIS.has(campaign.jenis);
    const midnight = isMidnight(s);
    if (!payday && !midnight) continue;
    const kind = workerKind(userId, L, a.peran);
    const tier = kind.jenis === "host" && kind.status_kerja === "freelance" ? tierAt(ctx.tiers, userId, s.tanggal) : "";
    const q = { peran: kind.jenis, status_kerja: kind.status_kerja, brand_id: s.brand_id, date: s.tanggal, tier };
    rows.push({
      a, s, campaign, midnight,
      lemburRate: ["lembur_additional", "lembur_reguler", "reguler"].map((jj) => pickRate(ctx, { ...q, jenis_jam: jj })).find(Boolean),
      transportRate: pickRate(ctx, { ...q, jenis_jam: "transport" }),
      transportAuto: campaigns.some((c) => c.transport_aktif && c.tgl_mulai <= s.tanggal && s.tanggal <= c.tgl_selesai),
      claims: adjustments.filter((x) => x.assignment_id === a.id && (x.jenis === "lembur_payday" || x.jenis === "transport_payday") && !x.membatalkan_id),
    });
  }
  return rows.sort((x, y) => y.s.mulai_at.localeCompare(x.s.mulai_at));
}

export async function submitPaydayClaim(
  u: SessionUser,
  input: { assignment_id: string; jenis: "lembur_payday" | "transport_payday"; jam?: number | null; alasan: string; bukti_url?: string },
  actor: Actor,
) {
  const L = await loadLookups();
  if (!canClaimPayday(L, u.id)) throw new RuleError("Pengajuan lembur/transport Payday untuk Host in-house dan OP");
  const row = (await paydaySessions(u.id)).find((r) => r.a.id === input.assignment_id);
  if (!row) throw new RuleError(`Sesi tidak termasuk sesi Payday/midnight sale Anda dalam ${KLAIM_HARI} hari terakhir, atau belum selesai`);
  if (input.jenis === "lembur_payday") {
    const jam = Number(input.jam);
    if (!Number.isFinite(jam) || jam <= 0 || jam > 8) throw new RuleError("Jam lembur antara 0,5 dan 8 jam");
    if (!input.alasan.trim()) throw new RuleError("Tuliskan jam berapa sampai jam berapa dan alasannya");
    if (!input.bukti_url) throw new RuleError("Unggah bukti jam selesai (screenshot dashboard live atau chat Koordinator)");
    if (!row.lemburRate) throw new RuleError("Tarif lembur untuk peran Anda belum diatur; hubungi Koordinator");
    return createAdjustment(u, { jenis: "lembur_payday", user_id: u.id, assignment_id: row.a.id, nilai_jam: Math.round(jam * 2) / 2, alasan: input.alasan.trim(), bukti_url: input.bukti_url, data: { tanggal: row.s.tanggal } }, actor);
  }
  if (row.transportAuto) throw new RuleError("Transport tanggal ini sudah dihitung otomatis dari kalender kampanye");
  if (!row.transportRate?.nilai) throw new RuleError("Tarif transport untuk peran Anda belum diatur; hubungi Koordinator");
  return createAdjustment(u, {
    jenis: "transport_payday", user_id: u.id, assignment_id: row.a.id, nilai_rupiah: row.transportRate.nilai,
    alasan: input.alasan.trim() || "Transport sesi Payday/midnight sale", data: { tanggal: row.s.tanggal },
  }, actor);
}
