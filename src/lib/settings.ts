import "server-only";
import { all, insert, update, Actor } from "./db";

/**
 * Semua angka bisnis adalah pengaturan (prinsip desain 5). Nilai di sini hanya
 * usulan PRD sebagai bawaan; Super Admin mengubahnya dari menu Pengaturan.
 */
export const DEFAULT_SETTINGS = {
  toleransi_telat_menit: { nilai: "10", ket: "Check-in setelah jam mulai + toleransi dianggap terlambat" },
  toleransi_pulang_awal_menit: { nilai: "10", ket: "Check-out sebelum jam selesai − toleransi dianggap pulang awal" },
  checkin_buka_menit: { nilai: "30", ket: "Tombol check-in aktif sekian menit sebelum sesi" },
  auto_tutup_checkout_menit: { nilai: "60", ket: "Tidak check-out sampai sekian menit setelah sesi → ditutup otomatis" },
  radius_default_meter: { nilai: "100", ket: "Radius absen bawaan jika studio tidak punya radius" },
  jeda_minimal_jam: { nilai: "10", ket: "Jeda minimal antara akhir sesi malam dan sesi berikutnya" },
  batas_jam_inhouse_mingguan: { nilai: "40", ket: "Batas jam in-house per minggu sebelum lembur" },
  batas_jam_freelance_mingguan: { nilai: "48", ket: "Batas jam freelance per minggu (bawaan)" },
  maks_jam_tanpa_jeda: { nilai: "3", ket: "Peringatan jika satu orang memegang lebih dari sekian jam tanpa jeda" },
  jam_malam_perempuan: { nilai: "23:00-07:00", ket: "Peringatan host perempuan di rentang jam ini" },
  tracker_batas_menit: { nilai: "30", ket: "Laporan lewat sekian menit setelah sesi ditandai terlambat" },
  tracker_batas_jam_koordinator: { nilai: "24", ket: "Lewat sekian jam hanya bisa diisi dengan persetujuan Koordinator" },
  anomali_kali_atas: { nilai: "3", ket: "Nilai di atas N× rata-rata 4 minggu ditandai anomali" },
  anomali_kali_bawah: { nilai: "0.3333", ket: "Nilai di bawah N× rata-rata 4 minggu ditandai anomali" },
  screenshot_wajib_brand: { nilai: "[]", ket: "Daftar id brand yang wajib screenshot (JSON array)" },
  jam_additional: { nilai: "22:00-02:00", ket: "Rentang jam lembur additional" },
  adjustment_batas_jam_koordinator: { nilai: "4", ket: "Koordinator boleh menyetujui penyesuaian sampai sekian jam" },
  adjustment_batas_rupiah_koordinator: { nilai: "300000", ket: "Koordinator boleh menyetujui penyesuaian sampai sekian rupiah" },
  bobot_leaderboard_host: { nilai: '{"gmv_jam":40,"gpm":20,"konversi":15,"kehadiran":10,"kehadiran_jadwal":5,"qc":10,"laporan_lengkap":0}', ket: 'Bobot leaderboard host (%), total 100. "kehadiran" = ketepatan waktu, "kehadiran_jadwal" = kehadiran vs jadwal. QC fase 3 dibagi ke tiga indeks' },
  bobot_leaderboard_op: { nilai: '{"laporan_tepat":25,"lolos_verifikasi":25,"checklist":20,"kehadiran":15,"gmv_jam":15}', ket: "Bobot leaderboard OP (%)" },
  leaderboard_min_jam_host: { nilai: "10", ket: "Minimal jam live host per bulan untuk masuk leaderboard" },
  leaderboard_min_sesi_op: { nilai: "10", ket: "Minimal sesi OP per bulan untuk masuk leaderboard" },
  impor_toleransi_menit: { nilai: "30", ket: "Impor Seller Center: selisih maksimal jam mulai di file dengan jam sesi terjadwal (menit)" },
  pemetaan_impor_seller_center: { nilai: "{}", ket: 'Impor Seller Center: tambahan nama kolom per platform, mis. {"shopee":{"gmv":["Penjualan Bersih"]}}. Kosong = pemetaan bawaan' },
  nama_perusahaan: { nilai: "Heygroup", ket: "Nama perusahaan di kop PDF" },
  alamat_perusahaan: { nilai: "", ket: "Alamat di kop PDF" },
  kota_dokumen: { nilai: "Jakarta", ket: "Kota penerbitan dokumen (tempat, tanggal) di PDF" },
  department_pengaju: { nilai: "Online Commercial", ket: "Department di Form Pengajuan Pembayaran" },
  format_nomor_pembayaran: { nilai: "PAY/{BRAND}/{YYYY}/{MM}/{SEQ}", ket: "Format nomor dokumen pembayaran" },
  format_nomor_memo: { nilai: "MEMO/{BRAND}/{YYYY}/{MM}/{SEQ}", ket: "Format nomor internal memo" },
  format_nomor_adjustment: { nilai: "ADJ/{YYYY}/{MM}/{SEQ}", ket: "Format nomor catatan manual" },
  // Spesifikasi 30 Des 2026 (B1–B6, M2): lembur karyawan diajukan di Talenta; Host Live hanya mengestimasi dan mengingatkan.
  batas_lembur_brand: { nilai: '{"Heylocal":35,"Heymale":35,"Boonaboo":30}', ket: "Lembur karyawan: batas jam per minggu (Senin–Minggu) per nama brand. Host multi-brand memakai batas brand utamanya (jam terbanyak minggu itu)" },
  batas_lembur_default: { nilai: "35", ket: "Lembur karyawan: batas jam per minggu untuk brand yang tidak disebut di atas" },
  libur_nasional: { nilai: '["2026-12-25","2027-01-01","2027-01-05","2027-02-06","2027-03-08","2027-03-10","2027-03-11","2027-03-26","2027-03-28","2027-05-01","2027-05-06","2027-05-17","2027-05-20","2027-06-01","2027-06-06","2027-08-15","2027-08-17","2027-12-25","2027-12-26"]', ket: 'Daftar tanggal libur nasional (2027: 18 tanggal dari koordinator; cuti bersama tidak termasuk), mis. ["2027-01-01","2027-03-20"]. Semua jam host karyawan di tanggal ini dihitung lembur dan tidak masuk batas mingguan' },
  tarif_lembur_estimasi: { nilai: "30000", ket: "Lembur karyawan: tarif per jam untuk estimasi biaya (ROAS). Bayarnya tetap lewat Talenta" },
  transport_payday_rupiah: { nilai: "50000", ket: "Uang transport host karyawan per pengajuan Payday/Twindate" },
  makan_payday_rupiah: { nilai: "25000", ket: "Uang makan host karyawan per pengajuan Payday/Twindate" },
  transport_otomatis_kampanye: { nilai: "tidak", ket: '"ya" = transport dihitung otomatis dari kalender kampanye. Bawaan "tidak": transport lewat pengajuan host karyawan agar tidak dibayar dua kali' },
  tanggal_payday: { nilai: "25,26", ket: "Tanggal Payday tiap bulan (dipisah koma) untuk label dan filter leaderboard, Shopee dan TikTok. Kalender kampanye tetap berlaku" },
  twindate_otomatis: { nilai: "ya", ket: "Beri label Twindate otomatis pada tanggal kembar (1.1, 2.2, …, 12.12): ya atau tidak" },
  nama_tier: { nilai: '{"1":"Tier 1","2":"Tier 2","3":"Tier 3"}', ket: "Nama tier fee host freelance. Tarif tiap tier diatur di Data Master → Rate card (bawaan Tier 1 Rp50.000, Tier 2 Rp60.000, Tier 3 Rp75.000; tanpa tier Rp75.000)" },
  syarat_tier: { nilai: '{"2":{"bulan":3,"skor":50,"kehadiran":90},"3":{"bulan":6,"skor":70,"kehadiran":95}}', ket: "Syarat saran naik tier: minimal bulan bekerja, skor leaderboard bulan lalu, dan kehadiran (%). Aplikasi hanya memberi saran; Koordinator yang memutuskan" },
  hari_publikasi_jadwal: { nilai: "0", ket: "Hari publikasi jadwal (0=Minggu, 6=Sabtu)" },
  bayar_wajib_final: { nilai: "tidak", ket: "ya = fee dan lembur hanya dihitung dari sesi yang datanya sudah final (minggunya dikunci Koordinator di Status data). tidak = cukup absensi dan laporan terverifikasi" },
  roas_item_tambahan: { nilai: "[]", ket: "Item biaya tambahan di halaman ROAS (diatur Koordinator/Admin di halaman ROAS → Biaya)" },
  gaji_boleh_lihat: { nilai: "", ket: "Selain Finance, HR, Super Admin, dan Koordinator: email atau no. WA pengguna yang boleh melihat gaji per orang (pisahkan dengan koma)" },
} as const;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;

export async function getSettings(): Promise<Record<SettingKey, string>> {
  const rows = await all("app_settings");
  const out = Object.fromEntries(
    Object.entries(DEFAULT_SETTINGS).map(([k, v]) => [k, v.nilai]),
  ) as Record<SettingKey, string>;
  for (const r of rows) if (r.kunci in out) out[r.kunci as SettingKey] = r.nilai;
  return out;
}

export async function settingNum(key: SettingKey): Promise<number> {
  return Number((await getSettings())[key]);
}

export async function setSetting(key: SettingKey, nilai: string, actor: Actor) {
  const rows = await all("app_settings", { fresh: true });
  const ex = rows.find((r) => r.kunci === key);
  if (ex) return update("app_settings", ex.id, { nilai }, actor);
  return insert("app_settings", { kunci: key, nilai, keterangan: DEFAULT_SETTINGS[key].ket }, actor);
}

/** "22:00-02:00" → [menitMulai, menitSelesai] dari tengah malam. */
export function parseRange(v: string): [number, number] {
  const [a, b] = v.split("-");
  const m = (s: string) => {
    const [h, mm] = s.trim().split(":").map(Number);
    return h * 60 + (mm || 0);
  };
  return [m(a), m(b)];
}
