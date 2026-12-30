import "server-only";
import { AsyncLocalStorage } from "async_hooks";
import { all, find, insertMany, update, Row } from "./db";

const buffer = new AsyncLocalStorage<Partial<Row<"notifications">>[]>();

/**
 * Mengumpulkan semua notifikasi yang dibuat di dalam `fn` lalu menulisnya
 * sekali di akhir (dipakai tugas berkala yang mengirim banyak pengingat).
 */
export async function batchNotifications<R>(fn: () => Promise<R>): Promise<R> {
  const rows: Partial<Row<"notifications">>[] = [];
  try {
    return await buffer.run(rows, fn);
  } finally {
    if (rows.length) await insertMany("notifications", rows, null);
  }
}

/**
 * M10 Notifikasi. Kanal: aplikasi (selalu), WhatsApp (utama), email (cadangan).
 *
 * WhatsApp Business API dan email dikirim lewat penyedia yang dikonfigurasi
 * di env (WA_WEBHOOK_URL / EMAIL_WEBHOOK_URL). Tanpa penyedia, pesan tercatat
 * dengan status "antri" sehingga bisa dikirim belakangan.
 */

export const DEFAULT_TEMPLATES: Record<string, { judul: string; isi: string }> = {
  ketersediaan_dibuka: { judul: "Form ketersediaan dibuka", isi: "Halo {nama}, form ketersediaan minggu {minggu} sudah dibuka. Mohon diisi sebelum Jumat siang." },
  pengingat_ketersediaan: { judul: "Pengingat ketersediaan", isi: "Halo {nama}, Anda belum mengisi ketersediaan minggu {minggu}." },
  pengingat_talenta: { judul: "Isi lembur di Talenta", isi: "Halo {nama}, {detail}. Ajukan lembur Anda di Talenta; Host Live hanya mencatat jamnya." },
  talenta_koordinator: { judul: "Host perlu isi lembur di Talenta", isi: "{host}: {detail}. Pastikan lemburnya diajukan di Talenta." },
  jadwal_terbit: { judul: "Jadwal terbit", isi: "Jadwal {brand} minggu {minggu} sudah terbit. Cek jadwal Anda di aplikasi." },
  jadwal_berubah: { judul: "Jadwal berubah", isi: "Ada perubahan jadwal: {detail}." },
  pengingat_h1: { judul: "Pengingat sesi besok", isi: "Besok {tanggal} Anda bertugas di {sesi}." },
  pengingat_2jam: { judul: "Sesi 2 jam lagi", isi: "Sesi {sesi} dimulai pukul {jam}." },
  belum_checkin: { judul: "Belum check-in", isi: "{nama} belum check-in untuk {sesi}." },
  laporan_belum_diisi: { judul: "Laporan belum diisi", isi: "Laporan sesi {sesi} belum diisi." },
  laporan_dikembalikan: { judul: "Laporan dikembalikan", isi: "Laporan sesi {sesi} dikembalikan: {catatan}" },
  izin_diputuskan: { judul: "Pengajuan {jenis} {keputusan}", isi: "Pengajuan {jenis} Anda tanggal {tanggal} {keputusan}." },
  slot_kosong: { judul: "Slot kosong", isi: "{brand} minggu {minggu}: {jumlah} slot ({jam} jam) masih kosong." },
  approval_menunggu: { judul: "Menunggu persetujuan", isi: "{dokumen} menunggu persetujuan Anda." },
  fee_dihitung: { judul: "Fee dihitung", isi: "Fee periode {periode} sudah dihitung. Mohon cek dan konfirmasi." },
  fee_dibayar: { judul: "Fee dibayar", isi: "Fee periode {periode} sebesar {nominal} sudah dibayar." },
  pembayaran_dikembalikan: { judul: "Pengajuan bayar dikembalikan", isi: "Finance mengembalikan {dokumen}: {catatan}. Perbaiki lalu ajukan ulang." },
  artikel_wajib_baca: { judul: "Artikel wajib baca", isi: "Ada artikel wajib baca: {judul}." },
  kontrak_akan_habis: { judul: "Kontrak akan habis", isi: "Kontrak {nama} berakhir {tanggal}." },
  kendala_checklist: { judul: "Kendala sebelum live", isi: "Kendala di sesi {sesi}: {kendala}" },
  adjustment_menunggu: { judul: "Catatan manual menunggu", isi: "Catatan {nomor} ({jenis}) menunggu persetujuan." },
  adjustment_diputuskan: { judul: "Catatan manual {keputusan}", isi: "Catatan {nomor} {keputusan}." },
  slot_ditawarkan: { judul: "Slot kosong ditawarkan", isi: "Ada slot kosong {sesi}. Ambil di aplikasi jika bisa." },
};

/** Notifikasi jadwal dan pembayaran selalu dikirim (tidak bisa dimatikan pengguna). */
const ALWAYS = new Set(["jadwal_terbit", "jadwal_berubah", "fee_dihitung", "fee_dibayar", "pengingat_h1", "pengingat_2jam"]);

function render(text: string, vars: Record<string, string | number>) {
  return text.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}

async function sendExternal(kanal: "wa" | "email", to: string, judul: string, isi: string): Promise<boolean> {
  const url = kanal === "wa" ? process.env.WA_WEBHOOK_URL : process.env.EMAIL_WEBHOOK_URL;
  if (!url || !to) return false;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.NOTIFY_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.NOTIFY_WEBHOOK_TOKEN}` } : {}),
      },
      body: JSON.stringify({ kanal, to, judul, isi }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notify(
  userIds: string[],
  kode: string,
  vars: Record<string, string | number> = {},
  opts: { link?: string; external?: boolean } = {},
) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  const templates = await all("notification_templates");
  const tpl = templates.find((t) => t.kode === kode && t.aktif && (t.kanal === "aplikasi" || t.kanal === "semua" || !t.kanal));
  const def = DEFAULT_TEMPLATES[kode] ?? { judul: kode, isi: "" };
  const users = await all("users");
  const rows: Partial<Row<"notifications">>[] = [];
  for (const uid of ids) {
    const u = users.find((x) => x.id === uid);
    const v = { nama: u?.nama_panggilan || u?.nama_lengkap || "", ...vars };
    const judul = render(tpl?.judul || def.judul, v);
    const isi = render(tpl?.isi || def.isi, v);
    rows.push({ user_id: uid, template_kode: kode, kanal: "aplikasi", judul, isi, link: opts.link ?? "", payload: vars, status: "terkirim", dikirim_at: new Date().toISOString() });
    if (opts.external !== false) {
      const waTpl = templates.find((t) => t.kode === kode && t.kanal === "wa" && t.aktif);
      const waText = render(waTpl?.isi || isi, v);
      const ok = await sendExternal("wa", u?.no_wa ?? "", judul, waText);
      let emailOk = false;
      if (!ok) emailOk = await sendExternal("email", u?.email ?? "", judul, isi);
      rows.push({
        user_id: uid, template_kode: kode, kanal: ok ? "wa" : "email", judul, isi: waText, link: opts.link ?? "",
        payload: { ...vars, wajib: ALWAYS.has(kode) },
        status: ok || emailOk ? "terkirim" : process.env.WA_WEBHOOK_URL || process.env.EMAIL_WEBHOOK_URL ? "gagal" : "antri",
        dikirim_at: ok || emailOk ? new Date().toISOString() : "",
      });
    }
  }
  const buf = buffer.getStore();
  if (buf) buf.push(...rows);
  else await insertMany("notifications", rows, null);
}

export async function usersWithRole(code: string, brandId?: string): Promise<string[]> {
  const [roles, ur, access, users] = await Promise.all([all("roles"), all("user_roles"), all("user_brand_access"), all("users")]);
  const role = roles.find((r) => r.kode === code);
  if (!role) return [];
  let ids = ur.filter((x) => x.role_id === role.id).map((x) => x.user_id);
  ids = ids.filter((id) => users.find((u) => u.id === id && u.status !== "keluar" && u.status !== "nonaktif"));
  if (brandId && code === "brand_approval") {
    ids = ids.filter((id) => access.some((a) => a.user_id === id && a.brand_id === brandId));
  }
  return ids;
}

export async function markRead(userId: string, id: string) {
  const n = await find("notifications", id);
  if (!n || n.user_id !== userId) return;
  await update("notifications", id, { status: "dibaca", dibaca_at: new Date().toISOString() }, { id: userId });
}
