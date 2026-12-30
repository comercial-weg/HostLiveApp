import "server-only";
import { all, update, Row } from "../db";
import { notify, usersWithRole } from "../notify";
import { addDays, fmtDate, todayWib } from "../time";
import { loadLookups } from "./common";
import { isActiveAssignment } from "./schedule";

/** Host/OP yang dikelola HR (punya profil kerja). */
export function workers(L: Awaited<ReturnType<typeof loadLookups>>) {
  return L.users.filter((u) => L.profile.has(u.id) && !u.deleted_at).sort((a, b) => a.nama_lengkap.localeCompare(b.nama_lengkap));
}

export function sisaHari(selesai: string, today = todayWib()) {
  return Math.round((new Date(selesai + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86_400_000);
}

/** Kontrak aktif terbaru per orang. */
export function kontrakTerbaru(contracts: Row<"contracts">[], userId: string) {
  return contracts.filter((c) => c.user_id === userId && !c.deleted_at && c.status !== "batal").sort((a, b) => (b.mulai || "").localeCompare(a.mulai || "") || (b.created_at || "").localeCompare(a.created_at || ""))[0];
}

/**
 * Spesifikasi HR2: pengingat sebelum kontrak habis (30 dan 7 hari) untuk HR, Koordinator, dan
 * orangnya. Dipanggil cron harian; tidak dobel karena memakai `ref`.
 */
export async function kontrakReminders() {
  const [contracts, notifs, L] = await Promise.all([all("contracts"), all("notifications", { fresh: true }), loadLookups()]);
  const sent = new Set(notifs.map((n) => (n.payload as { ref?: string } | undefined)?.ref).filter(Boolean) as string[]);
  const pengelola = [...new Set([...(await usersWithRole("hr")), ...(await usersWithRole("koordinator"))])];
  const today = todayWib();
  let n = 0;
  for (const c of contracts) {
    if (c.deleted_at || c.status === "batal" || !c.selesai) continue;
    if (kontrakTerbaru(contracts, c.user_id)?.id !== c.id) continue;
    const sisa = sisaHari(c.selesai, today);
    if (sisa < 0) continue;
    // Batas terkecil yang sudah tercapai; batas yang lebih besar ikut dianggap terkirim
    // (kontrak yang diinput saat sisa 5 hari tidak menerima pengingat 30 lalu 7 hari berturut-turut).
    const kena = [7, 30].filter((b) => sisa <= b);
    if (!kena.length) continue;
    const ref = `kontrak:${c.id}:${kena[0]}`;
    const tercatat = new Set((c.pengingat_terkirim || "").split(",").filter(Boolean));
    if (sent.has(ref) || tercatat.has(ref)) continue;
    // Tandai dulu di kontrak sebelum mengirim, supaya cron berikutnya tidak mengirim ulang
    // walau pencatatan notifikasi gagal (kuota/timeout).
    for (const b of kena) tercatat.add(`kontrak:${c.id}:${b}`);
    await update("contracts", c.id, { pengingat_terkirim: [...tercatat].join(",") }, null, "pengingat kontrak");
    await notify([...pengelola, c.user_id], "kontrak_akan_habis", { ref, nama: L.userName(c.user_id), tanggal: fmtDate(c.selesai) }, { link: `/hr/kontrak` });
    sent.add(ref);
    n++;
  }
  return n;
}

export type RekapHadir = { user_id: string; terjadwal: number; hadir: number; terlambat: number; izin: number; tanpa_izin: number; menunggu: number };

/**
 * Spesifikasi HR4: rekap hadir, terlambat, izin, dan tanpa izin per orang untuk rentang tanggal.
 * Izin baru memengaruhi nilai setelah disetujui; yang masih diajukan dihitung terpisah ("menunggu").
 */
export async function rekapKehadiran(dari: string, sampai: string) {
  const [sessions, assignments, leaves] = await Promise.all([all("live_sessions"), all("session_assignments"), all("leave_requests")]);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const out = new Map<string, RekapHadir>();
  const get = (id: string) => out.get(id) ?? out.set(id, { user_id: id, terjadwal: 0, hadir: 0, terlambat: 0, izin: 0, tanpa_izin: 0, menunggu: 0 }).get(id)!;
  const now = new Date().toISOString();
  const cover = (l: Row<"leave_requests">, tgl: string) => l.tgl_mulai <= tgl && (l.tgl_selesai || l.tgl_mulai) >= tgl;
  for (const a of assignments) {
    const s = sMap.get(a.session_id);
    if (!s || s.tanggal < dari || s.tanggal > sampai || s.status === "batal" || s.selesai_at > now) continue;
    const lv = leaves.filter((l) => l.user_id === a.user_id && cover(l, s.tanggal) && l.jenis !== "tukar_shift");
    // Sesi yang dibatalkan karena izin disetujui tetap tercatat sebagai izin.
    if (!isActiveAssignment(a)) {
      if (a.status === "batal" && lv.some((l) => l.status === "disetujui")) get(a.user_id).izin++;
      continue;
    }
    const r = get(a.user_id);
    r.terjadwal++;
    if (a.status === "hadir") r.hadir++;
    else if (a.status === "terlambat") {
      r.hadir++;
      r.terlambat++;
    } else if (lv.some((l) => l.status === "disetujui")) r.izin++;
    else if (lv.some((l) => l.status === "diajukan")) r.menunggu++;
    else r.tanpa_izin++;
  }
  return out;
}

/** Spesifikasi HR5: riwayat perubahan tarif, tier, kontrak, dan bayaran (dari log audit). */
export const RIWAYAT_ENTITAS: Record<string, string> = {
  rate_cards: "Tarif",
  worker_tiers: "Tier",
  contracts: "Kontrak",
  payment_periods: "Periode bayar",
  payment_requests: "Pengajuan bayar",
  payment_items: "Item bayar",
  payment_proofs: "Bukti bayar",
  adjustments: "Penyesuaian",
};

export async function riwayatPerubahan(filter: { entitas?: string; dari?: string; sampai?: string }) {
  const logs = await all("audit_logs");
  const dari = filter.dari || addDays(todayWib(), -30);
  const sampai = filter.sampai || todayWib();
  return logs
    .filter((l) => (filter.entitas ? l.entitas === filter.entitas : l.entitas in RIWAYAT_ENTITAS))
    .filter((l) => {
      const d = (l.waktu || l.created_at || "").slice(0, 10);
      return d >= dari && d <= sampai;
    })
    .sort((a, b) => (b.waktu || b.created_at).localeCompare(a.waktu || a.created_at));
}

/** Ringkas perubahan: hanya kolom yang berbeda, nilai lama → nilai baru. */
export function diffAudit(sebelum: unknown, sesudah: unknown): { kolom: string; lama: string; baru: string }[] {
  const a = (sebelum && typeof sebelum === "object" ? sebelum : {}) as Record<string, unknown>;
  const b = (sesudah && typeof sesudah === "object" ? sesudah : {}) as Record<string, unknown>;
  const skip = new Set(["id", "created_at", "updated_at", "created_by", "deleted_at"]);
  const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : typeof v === "object" ? JSON.stringify(v) : String(v));
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => !skip.has(k) && fmt(a[k]) !== fmt(b[k]))
    .map((k) => ({ kolom: k, lama: fmt(a[k]), baru: fmt(b[k]) }));
}
