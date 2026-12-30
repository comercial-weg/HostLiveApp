import { Row } from "../db";
import { SettingKey } from "../settings";
import { wibParts } from "../time";

/**
 * Spesifikasi L3–L5: label sesi Payday / Twindate.
 * - Kampanye di Kalender kampanye (jenis payday / double_date) selalu menang.
 * - Tanpa kampanye: tanggal Payday dari Pengaturan (bawaan 25 dan 26 tiap bulan) dan Twindate
 *   otomatis (tanggal = bulan, mis. 12.12), untuk Shopee dan TikTok.
 * - Sesi lewat tengah malam tetap ikut tanggal mulai untuk perhitungan, tapi diberi label bila
 *   sebagian jamnya jatuh di hari Payday/Twindate (sesi 11 Des 23.30 termasuk 12.12).
 */
export type EventLabel = "payday" | "twindate" | "";

export const EVENT_NAMA: Record<Exclude<EventLabel, "">, string> = { payday: "Payday", twindate: "Twindate" };

export type EventRules = { paydayDays: Set<number>; twindate: boolean };

export function eventRules(settings: Record<SettingKey, string>): EventRules {
  const days = String(settings.tanggal_payday ?? "")
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 31);
  return { paydayDays: new Set(days), twindate: settings.twindate_otomatis !== "tidak" };
}

function byDate(iso: string, rules: EventRules): EventLabel {
  const p = wibParts(iso);
  if (rules.paydayDays.has(p.day)) return "payday";
  if (rules.twindate && p.day === p.month) return "twindate";
  return "";
}

export function eventLabel(s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at" | "campaign_id">, campaignJenis: Map<string, string>, rules: EventRules): EventLabel {
  const jenis = s.campaign_id ? campaignJenis.get(s.campaign_id) : "";
  if (jenis === "payday") return "payday";
  if (jenis === "double_date") return "twindate";
  const a = byDate(s.mulai_at, rules);
  if (a) return a;
  // Bagian sesi setelah tengah malam (selesai tepat 00.00 tidak dihitung).
  const akhir = new Date(new Date(s.selesai_at).getTime() - 60_000).toISOString();
  return wibParts(akhir).day !== wibParts(s.mulai_at).day ? byDate(akhir, rules) : "";
}
