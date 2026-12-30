import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { can } from "@/lib/rbac";
import { DEFAULT_SETTINGS, SettingKey, getSettings } from "@/lib/settings";
import { Card, Field, LinkBtn, PageHeader, input } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { saveSettingsAction } from "./actions";

export const dynamic = "force-dynamic";

const GROUPS: { title: string; keys: SettingKey[] }[] = [
  { title: "Perusahaan, kop, dan nomor dokumen", keys: ["nama_perusahaan", "alamat_perusahaan", "department_pengaju", "format_nomor_pembayaran", "format_nomor_memo", "format_nomor_adjustment"] },
  { title: "Absensi", keys: ["checkin_buka_menit", "toleransi_telat_menit", "toleransi_pulang_awal_menit", "auto_tutup_checkout_menit", "radius_default_meter"] },
  { title: "Aturan jadwal", keys: ["jeda_minimal_jam", "batas_jam_inhouse_mingguan", "batas_jam_freelance_mingguan", "maks_jam_tanpa_jeda", "jam_malam_perempuan", "hari_publikasi_jadwal"] },
  { title: "Tracker dan verifikasi", keys: ["tracker_batas_menit", "tracker_batas_jam_koordinator", "anomali_kali_atas", "anomali_kali_bawah"] },
  { title: "Pembayaran dan catatan manual", keys: ["jam_additional", "adjustment_batas_jam_koordinator", "adjustment_batas_rupiah_koordinator"] },
  { title: "Lembur & transport karyawan", keys: ["batas_lembur_brand", "batas_lembur_default", "libur_nasional", "tarif_lembur_estimasi", "transport_payday_rupiah", "makan_payday_rupiah", "transport_otomatis_kampanye"] },
  { title: "Tier fee host freelance", keys: ["nama_tier", "syarat_tier"] },
  { title: "Leaderboard", keys: ["bobot_leaderboard_host", "bobot_leaderboard_op", "leaderboard_min_jam_host", "leaderboard_min_sesi_op", "tanggal_payday", "twindate_otomatis"] },
  { title: "Impor Seller Center", keys: ["impor_toleransi_menit", "pemetaan_impor_seller_center"] },
  { title: "ROAS live", keys: ["gaji_boleh_lihat"] },
  { title: "Data final", keys: ["bayar_wajib_final"] },
];

export default async function SettingsPage() {
  const u = await requireUser("master");
  const s = await getSettings();
  const brands = await all("brands");
  const ssBrands: string[] = (() => {
    try {
      return JSON.parse(s.screenshot_wajib_brand) as string[];
    } catch {
      return [];
    }
  })();
  const admin = can(u, "master", "K");
  const grouped = new Set(GROUPS.flatMap((g) => g.keys));
  const rest = (Object.keys(DEFAULT_SETTINGS) as SettingKey[]).filter((k) => !grouped.has(k) && k !== "screenshot_wajib_brand" && k !== "roas_item_tambahan");

  return (
    <div className="space-y-4">
      <PageHeader title="Pengaturan" desc="Semua angka bisnis diatur di sini tanpa developer. Perubahan tercatat di log audit." actions={<LinkBtn href="/master">← Data Master</LinkBtn>} />
      <Form action={saveSettingsAction} className="space-y-4">
        <fieldset disabled={!admin} className="space-y-4">
          {[...GROUPS, ...(rest.length ? [{ title: "Lainnya", keys: rest }] : [])].map((g) => (
            <Card key={g.title} title={g.title}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {g.keys.map((k) => (
                  <Field key={k} label={k.replace(/_/g, " ")} hint={`${DEFAULT_SETTINGS[k].ket}. Bawaan: ${DEFAULT_SETTINGS[k].nilai || "(kosong)"}`}>
                    {k === "hari_publikasi_jadwal" ? (
                      <select name={k} defaultValue={s[k]} className={input}>
                        {["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"].map((h, i) => <option key={i} value={i}>{h}</option>)}
                      </select>
                    ) : k === "transport_otomatis_kampanye" || k === "twindate_otomatis" || k === "bayar_wajib_final" ? (
                      <select name={k} defaultValue={s[k]} className={input}>
                        <option value="tidak">tidak</option>
                        <option value="ya">ya</option>
                      </select>
                    ) : (
                      <input name={k} defaultValue={s[k]} className={input + (s[k].startsWith("{") || s[k].startsWith("[") ? " font-mono text-xs" : "")} />
                    )}
                  </Field>
                ))}
              </div>
              {g.title === "Leaderboard" && <p className="mt-2 text-xs text-slate-500">Perubahan bobot berlaku mulai bulan berikutnya. Bobot dinormalkan ke 100%. Komponen host yang bisa ditambah (bawaan 0): kehadiran_jadwal (kehadiran vs jadwal), laporan_lengkap (sesi berlaporan terverifikasi).</p>}
              {g.title === "Lembur & transport karyawan" && <p className="mt-2 text-xs text-slate-500">Lembur karyawan diajukan di Talenta; Host Live hanya memperkirakan jam di atas batas mingguan (per menit) dan mengirim pengingat. Jam di hari libur nasional dihitung lembur seluruhnya dan tidak masuk batas mingguan. Host yang live di beberapa brand memakai batas brand dengan jam terbanyak minggu itu.</p>}
                            {g.title === "Impor Seller Center" && <p className="mt-2 text-xs text-slate-500">Field yang bisa dipetakan: waktu_mulai, tanggal, jam_mulai, durasi, gmv, views, penonton_unik, peak_viewers, avg_concurrent, avg_watch_detik, likes, komentar, share, follower_baru, tayangan_feed, impresi_produk, klik_produk, add_to_cart, pesanan, pembeli, item_terjual.</p>}
            </Card>
          ))}
          <Card title="Screenshot wajib per brand">
            <p className="mb-2 text-xs text-slate-500">Selama masa sosialisasi screenshot opsional. Centang brand yang mulai wajib melampirkan screenshot di laporan tracker.</p>
            <div className="flex flex-wrap gap-4 text-sm">
              {brands.length === 0 && <span className="text-slate-400">Belum ada brand.</span>}
              {brands.map((b) => (
                <label key={b.id} className="flex min-h-11 items-center gap-2 lg:min-h-0">
                  <input type="checkbox" name="ss_brand" value={b.id} defaultChecked={ssBrands.includes(b.id)} className="h-4 w-4" /> {b.nama}
                </label>
              ))}
            </div>
          </Card>
        </fieldset>
        {admin && <Submit>Simpan pengaturan</Submit>}
      </Form>
    </div>
  );
}
