import "server-only";
import { Row } from "../db";
import { SettingKey } from "../settings";
import { addDays, todayWib } from "../time";

/**
 * Spesifikasi T1–T6: tier fee host freelance.
 * - Tanpa tier: tarif "Semua tier" (Rp75.000) dan tanda "belum ada tier".
 * - Syarat naik tier hanya saran (T4); Koordinator yang memutuskan.
 */
export type SyaratTier = Record<string, { bulan: number; skor: number; kehadiran: number }>;

export function namaTier(settings: Record<SettingKey, string>, tier: string) {
  if (!tier) return "Belum ada tier";
  try {
    return (JSON.parse(settings.nama_tier || "{}") as Record<string, string>)[tier] || `Tier ${tier}`;
  } catch {
    return `Tier ${tier}`;
  }
}

export function syaratTier(settings: Record<SettingKey, string>): SyaratTier {
  try {
    return JSON.parse(settings.syarat_tier || "{}");
  } catch {
    return {};
  }
}

/** Lama bekerja (bulan penuh) dari kontrak pertama atau sesi pertama. */
export function bulanBekerja(userId: string, contracts: Row<"contracts">[], firstSession: string | undefined, today = todayWib()) {
  const mulai = [...contracts.filter((c) => c.user_id === userId && c.mulai).map((c) => c.mulai), firstSession].filter(Boolean).sort()[0];
  if (!mulai) return 0;
  const [y1, m1, d1] = mulai!.split("-").map(Number);
  const [y2, m2, d2] = today.split("-").map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
}

export type SaranTier = { tier: string; nama: string; ok: boolean; alasan: string[] };

/** Saran tier tertinggi yang syaratnya terpenuhi (di atas tier sekarang). */
export function saranTier(
  settings: Record<SettingKey, string>,
  now: string,
  data: { bulan: number; skor: number | null; kehadiran: number | null },
): SaranTier | null {
  const syarat = syaratTier(settings);
  const tiers = Object.keys(syarat).sort();
  let best: SaranTier | null = null;
  let next: SaranTier | null = null;
  for (const t of tiers) {
    if (now && t <= now) continue;
    const s = syarat[t];
    const kurang: string[] = [];
    if (data.bulan < s.bulan) kurang.push(`baru ${data.bulan} dari ${s.bulan} bulan`);
    if (data.skor === null) kurang.push("skor bulan lalu belum ada");
    else if (data.skor < s.skor) kurang.push(`skor ${Math.round(data.skor)} < ${s.skor}`);
    if (data.kehadiran === null) kurang.push("kehadiran belum ada");
    else if (data.kehadiran * 100 < s.kehadiran) kurang.push(`kehadiran ${Math.round(data.kehadiran * 100)}% < ${s.kehadiran}%`);
    const row = { tier: t, nama: namaTier(settings, t), ok: !kurang.length, alasan: kurang };
    if (row.ok) best = row;
    else if (!next) next = row;
  }
  return best ?? next;
}

export function bulanLalu(today = todayWib()) {
  return addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
}
