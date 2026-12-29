"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { can } from "@/lib/rbac";
import { DEFAULT_SETTINGS, SettingKey, getSettings, parseRange, setSetting } from "@/lib/settings";

const NUMERIC: SettingKey[] = [
  "toleransi_telat_menit", "toleransi_pulang_awal_menit", "checkin_buka_menit", "auto_tutup_checkout_menit",
  "radius_default_meter", "jeda_minimal_jam", "batas_jam_inhouse_mingguan", "batas_jam_freelance_mingguan",
  "maks_jam_tanpa_jeda", "tracker_batas_menit", "tracker_batas_jam_koordinator", "anomali_kali_atas",
  "anomali_kali_bawah", "adjustment_batas_jam_koordinator", "adjustment_batas_rupiah_koordinator",
  "leaderboard_min_jam_host", "leaderboard_min_sesi_op", "hari_publikasi_jadwal", "impor_toleransi_menit",
];
const JSON_KEYS: SettingKey[] = ["bobot_leaderboard_host", "bobot_leaderboard_op"];
const RANGE_KEYS: SettingKey[] = ["jam_malam_perempuan", "jam_additional"];

export const saveSettingsAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  if (!can(u, "master", "K")) return { ok: false, error: "Hanya Super Admin yang bisa mengubah pengaturan." };
  const current = await getSettings();
  const errors: string[] = [];
  const changes: [SettingKey, string][] = [];
  for (const key of Object.keys(DEFAULT_SETTINGS) as SettingKey[]) {
    let v: string;
    if (key === "screenshot_wajib_brand") v = JSON.stringify(fd.getAll("ss_brand").map(String));
    else {
      if (!fd.has(key)) continue;
      v = str(fd, key);
    }
    const label = key.replace(/_/g, " ");
    if (NUMERIC.includes(key) && (v === "" || !Number.isFinite(Number(v)) || Number(v) < 0)) errors.push(`${label}: harus angka ≥ 0`);
    if (key === "hari_publikasi_jadwal" && !(Number(v) >= 0 && Number(v) <= 6)) errors.push(`${label}: 0–6`);
    if (key === "pemetaan_impor_seller_center") {
      try {
        const o = JSON.parse(v || "{}") as unknown;
        if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error();
      } catch {
        errors.push(`${label}: format JSON salah, contoh {"shopee":{"gmv":["Penjualan Bersih"]}}`);
      }
    }
    if (JSON_KEYS.includes(key)) {
      try {
        const o = JSON.parse(v) as Record<string, number>;
        const sum = Object.values(o).reduce((a, b) => a + Number(b), 0);
        if (Math.round(sum) !== 100) errors.push(`${label}: total bobot harus 100 (sekarang ${sum})`);
      } catch {
        errors.push(`${label}: format JSON salah`);
      }
    }
    if (RANGE_KEYS.includes(key)) {
      const [a, b] = parseRange(v);
      if (!/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(v) || !Number.isFinite(a) || !Number.isFinite(b)) errors.push(`${label}: format HH:MM-HH:MM`);
    }
    if (key.startsWith("format_nomor") && !v.includes("{SEQ}")) errors.push(`${label}: wajib memuat {SEQ}`);
    if (v !== current[key]) changes.push([key, v]);
  }
  if (errors.length) return { ok: false, error: errors.join("\n") };
  const actor = await actorOf(u);
  for (const [k, v] of changes) await setSetting(k, v, actor);
  revalidatePath("/master/pengaturan");
  return { ok: true, message: changes.length ? `${changes.length} pengaturan disimpan.` : "Tidak ada perubahan." };
});
