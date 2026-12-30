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
  "batas_lembur_default", "tarif_lembur_estimasi", "transport_payday_rupiah", "makan_payday_rupiah",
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
    if (key === "tanggal_payday" && !v.split(/[,\s]+/).filter(Boolean).every((d) => Number.isInteger(Number(d)) && Number(d) >= 1 && Number(d) <= 31)) errors.push(`${label}: daftar tanggal 1–31 dipisah koma, contoh 25,26`);
    if ((key === "transport_otomatis_kampanye" || key === "twindate_otomatis" || key === "bayar_wajib_final") && !["ya", "tidak"].includes(v)) errors.push(`${label}: isi ya atau tidak`);
    if (key === "batas_lembur_brand" || key === "nama_tier") {
      try {
        const o = JSON.parse(v || "{}") as Record<string, unknown>;
        if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error();
        if (key === "batas_lembur_brand" && Object.values(o).some((n) => !(Number(n) > 0))) throw new Error();
      } catch {
        errors.push(key === "nama_tier" ? `${label}: format JSON salah, contoh {"1":"Tier 1"}` : `${label}: format JSON salah, contoh {"Heylocal":35,"Boonaboo":30}`);
      }
    }
    if (key === "syarat_tier") {
      try {
        const o = JSON.parse(v || "{}") as Record<string, Record<string, unknown>>;
        if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error();
        for (const s of Object.values(o)) if (!["bulan", "skor", "kehadiran"].every((k) => Number.isFinite(Number(s?.[k])))) throw new Error();
      } catch {
        errors.push(`${label}: format JSON salah, contoh {"2":{"bulan":3,"skor":50,"kehadiran":90}}`);
      }
    }
    if (key === "libur_nasional") {
      try {
        const a = JSON.parse(v || "[]") as unknown[];
        if (!Array.isArray(a) || a.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(String(d)))) throw new Error();
      } catch {
        errors.push(`${label}: daftar tanggal JSON, contoh ["2027-01-01","2027-02-06"]`);
      }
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
