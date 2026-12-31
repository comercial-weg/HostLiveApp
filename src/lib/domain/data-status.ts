import "server-only";
import { all, insert, nowIso, Row, RuleError, serialize, update, type Actor } from "../db";
import { SessionUser, canSeeBrand, hasRole } from "../rbac";
import { addDays, fmtDate, mondayOf, todayWib } from "../time";
import { loadLookups, sessionLabel } from "./common";

/**
 * Spesifikasi O1/O2/O4/D1 — status data per sesi:
 * - sementara: angka dari OCR/isian host, belum dicek dengan file bulk;
 * - selisih: file bulk berbeda dari angka OCR/host (>1%), perlu dicek koordinator;
 * - terverifikasi: angka file dipakai (cocok, atau selisihnya sudah dicek), atau ditetapkan tanpa file;
 * - final: minggu itu sudah dikunci koordinator. Unggah ulang hanya sebelum dikunci.
 */
export type StatusData = "sementara" | "selisih" | "terverifikasi" | "final";
export const STATUS_DATA_LABEL: Record<StatusData, string> = { sementara: "Sementara", selisih: "Selisih", terverifikasi: "Terverifikasi", final: "Final" };
export const STATUS_DATA_TONE: Record<StatusData, "amber" | "red" | "blue" | "green"> = { sementara: "amber", selisih: "red", terverifikasi: "blue", final: "green" };

/** Toleransi kroscek (O5: angka TikTok dibulatkan seperti 1.75K). */
export const TOLERANSI_KROSCEK = 0.01;

export const lockKey = (brandId: string, tanggal: string) => `${brandId}|${mondayOf(tanggal)}`;

export function activeLocks(locks: Row<"data_locks">[]) {
  return new Set(locks.filter((l) => !l.deleted_at && !l.dibuka_at).map((l) => `${l.brand_id}|${l.minggu}`));
}

export function statusData(r: Pick<Row<"live_reports">, "status_data" | "sumber"> | undefined, s: Pick<Row<"live_sessions">, "brand_id" | "tanggal">, locked: Set<string>): StatusData | null {
  if (!r) return null;
  if (locked.has(lockKey(s.brand_id, s.tanggal))) return "final";
  if (r.status_data === "selisih" || r.status_data === "terverifikasi" || r.status_data === "sementara") return r.status_data;
  return r.sumber === "seller_center" ? "terverifikasi" : "sementara";
}

export async function loadLocks() {
  return activeLocks(await all("data_locks", { fresh: true }));
}

/** D1: data minggu yang sudah dikunci tidak boleh berubah dari jalur mana pun (laporan, koreksi, impor). */
export async function assertNotLocked(s: Pick<Row<"live_sessions">, "brand_id" | "tanggal">) {
  if ((await loadLocks()).has(lockKey(s.brand_id, s.tanggal))) {
    throw new RuleError("Data minggu ini sudah final (dikunci Koordinator di Status data). Buka kunci dulu bila angka perlu diubah.");
  }
}

export function canLockData(u: SessionUser) {
  return hasRole(u, "super_admin", "koordinator");
}

export type SesiData = {
  s: Row<"live_sessions">;
  label: string;
  r?: Row<"live_reports">;
  status: StatusData | null;
  /** Sesi multi-host tanpa porsi jam dan tanpa absen → penjualan dibagi rata sementara (perlu dicek). */
  bagiRata: boolean;
};

/** Ringkasan satu brand satu minggu untuk halaman Status data. */
export async function weekData(brandId: string, monday: string) {
  const [sessions, reports, locks, imports, L, asgs, logs] = await Promise.all([all("live_sessions"), all("live_reports"), all("data_locks", { fresh: true }), all("data_imports"), loadLookups(), all("session_assignments"), all("attendance_logs")]);
  const adaAbsen = new Set(logs.filter((l) => l.jenis === "masuk" && l.waktu_server && l.aktif !== false).map((l) => l.assignment_id));
  const bagiRataOf = (sid: string) => {
    const hs = asgs.filter((a) => a.session_id === sid && a.peran !== "op" && !a.deleted_at && !["diganti", "batal", "dibatalkan"].includes(a.status));
    return hs.length > 1 && !hs.some((a) => (a.porsi_jam ?? 0) > 0) && !hs.some((a) => adaAbsen.has(a.id));
  };
  const locked = activeLocks(locks);
  const sunday = addDays(monday, 6);
  const now = nowIso();
  const repBy = new Map(reports.filter((r) => !r.deleted_at).map((r) => [r.session_id, r]));
  const rows: SesiData[] = sessions
    .filter((s) => s.brand_id === brandId && s.tanggal >= monday && s.tanggal <= sunday && s.status !== "batal" && s.status !== "kosong" && s.selesai_at <= now)
    .sort((a, b) => a.mulai_at.localeCompare(b.mulai_at))
    .map((s) => {
      const r = repBy.get(s.id);
      return { s, label: sessionLabel(s, L), r, status: statusData(r, s, locked), bagiRata: bagiRataOf(s.id) };
    });
  // O4: baris file yang tidak menemukan sesi (hanya ada di file).
  const hanyaFile = imports
    .filter((i) => !i.deleted_at && i.brand_id === brandId && (i.created_at || "").slice(0, 10) >= addDays(monday, -7))
    .flatMap((i) => {
      const g = ((i.catatan_error as { gagal?: { baris: number; pesan?: string; mulai?: string; status?: string }[] } | null)?.gagal ?? []).filter((x) => (!x.status || x.status === "tidak_cocok") && (!x.mulai || (x.mulai.slice(0, 10) >= monday && x.mulai.slice(0, 10) <= sunday)));
      return g.map((x) => ({ jenis: i.jenis, baris: x.baris, pesan: x.pesan ?? "", at: i.created_at }));
    });
  const lock = locks.filter((l) => !l.deleted_at && l.brand_id === brandId && l.minggu === monday).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const count = (st: StatusData | null) => rows.filter((x) => x.status === st).length;
  return {
    rows,
    terkunci: locked.has(`${brandId}|${monday}`),
    lock,
    hanyaFile,
    jumlah: { sementara: count("sementara"), selisih: count("selisih"), terverifikasi: count("terverifikasi"), final: count("final"), tanpa: count(null) },
  };
}

/** D1: kunci minggu. Tidak boleh ada selisih, sementara, atau sesi tanpa laporan. */
export async function lockWeek(u: SessionUser, brandId: string, monday: string, actor: Actor) {
  if (!canLockData(u)) throw new RuleError("Hanya Koordinator atau Super Admin yang mengunci data.");
  if (!canSeeBrand(u, brandId)) throw new RuleError("Brand ini di luar lingkup Anda.");
  if (mondayOf(monday) !== monday) throw new RuleError("Minggu harus dimulai hari Senin.");
  if (addDays(monday, 6) >= todayWib()) throw new RuleError("Minggu ini belum selesai. Kunci setelah hari Minggu lewat dan semua file sudah diunggah.");
  return serialize(`data-lock:${brandId}|${monday}`, async () => {
  const w = await weekData(brandId, monday);
  if (w.terkunci) throw new RuleError("Minggu ini sudah dikunci.");
  if (!w.rows.length) throw new RuleError("Belum ada sesi yang selesai di minggu ini.");
  const masalah = [
    w.jumlah.selisih && `${w.jumlah.selisih} sesi selisih`,
    w.jumlah.sementara && `${w.jumlah.sementara} sesi masih sementara (belum ada di file)`,
    w.jumlah.tanpa && `${w.jumlah.tanpa} sesi belum punya laporan`,
  ].filter(Boolean);
  if (masalah.length) throw new RuleError(`Belum bisa dikunci: ${masalah.join(", ")}. Selesaikan dulu di daftar cek.`);
  await insert("data_locks", { brand_id: brandId, minggu: monday, dikunci_oleh: u.id, dikunci_at: nowIso(), dibuka_oleh: "", dibuka_at: "", alasan_buka: "" }, actor);
  return w.rows.length;
  });
}

export async function unlockWeek(u: SessionUser, brandId: string, monday: string, alasan: string, actor: Actor) {
  if (!canLockData(u)) throw new RuleError("Hanya Koordinator atau Super Admin yang membuka kunci data.");
  if (!alasan.trim()) throw new RuleError("Isi alasan membuka kunci.");
  if (!canSeeBrand(u, brandId)) throw new RuleError("Brand ini di luar lingkup Anda.");
  return serialize(`data-lock:${brandId}|${monday}`, async () => {
    // Buka semua baris kunci aktif (jaga-jaga bila pernah tercatat dobel).
    const locks = (await all("data_locks", { fresh: true })).filter((l) => !l.deleted_at && !l.dibuka_at && l.brand_id === brandId && l.minggu === monday);
    if (!locks.length) throw new RuleError("Minggu ini tidak sedang dikunci.");
    for (const lock of locks) await update("data_locks", lock.id, { dibuka_oleh: u.id, dibuka_at: nowIso(), alasan_buka: alasan.trim() }, actor, "buka kunci data");
  });
}

/** O2: koordinator sudah mengecek selisih → angka file dipakai, status terverifikasi. */
export async function resolveReport(u: SessionUser, reportId: string, cara: "cocok" | "tanpa_file", actor: Actor) {
  if (!canLockData(u)) throw new RuleError("Hanya Koordinator atau Super Admin.");
  const [reports, sessions, locks] = await Promise.all([all("live_reports", { fresh: true }), all("live_sessions"), loadLocks()]);
  const r = reports.find((x) => x.id === reportId);
  const s = r && sessions.find((x) => x.id === r.session_id);
  if (!r || !s) throw new RuleError("Laporan tidak ditemukan.");
  if (!canSeeBrand(u, s.brand_id)) throw new RuleError("Brand ini di luar lingkup Anda.");
  const st = statusData(r, s, locks);
  if (st === "final") throw new RuleError("Minggu ini sudah dikunci.");
  if (cara === "cocok" && st !== "selisih") throw new RuleError("Laporan ini tidak sedang selisih.");
  if (cara === "tanpa_file" && st !== "sementara") throw new RuleError("Hanya laporan sementara yang bisa ditetapkan tanpa file.");
  const ket = cara === "cocok" ? `Selisih dicek ${u.nama} ${fmtDate(nowIso().slice(0, 10))}: angka file dipakai.` : `Ditetapkan tanpa file bulk oleh ${u.nama} ${fmtDate(nowIso().slice(0, 10))}.`;
  await update("live_reports", r.id, { status_data: "terverifikasi", catatan_verifikasi: [r.catatan_verifikasi, ket].filter(Boolean).join(" ") }, actor, cara === "cocok" ? "selisih dicek" : "tetapkan tanpa file");
}
