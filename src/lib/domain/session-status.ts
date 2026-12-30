/**
 * Status sesi (Brief UI/UX bagian 12). Modul murni: dipakai beranda,
 * kartu Hari Saya, dan layar live supaya label dan tombol konsisten.
 *
 * Terjadwal → Absen dibuka (N menit sebelum mulai, dari Pengaturan) →
 * Belum hadir (10 menit sebelum mulai s.d. absen masuk) → Hadir → Live
 * (sudah absen masuk dan jam mulai tiba) → Selesai (absen pulang) →
 * Menunggu laporan → Menunggu verifikasi → Terverifikasi.
 *
 * "Live" hanya menyala bila host sudah absen masuk; sesi yang jamnya sudah
 * tiba tetapi belum ada absen masuk tampil sebagai "Belum hadir".
 * Status tampilan ini tidak mengubah hitungan terlambat (tetap dari absensi).
 */

export type SessionPhase =
  | "batal"
  | "terjadwal"
  | "absen_dibuka"
  | "belum_hadir"
  | "hadir"
  | "live"
  | "selesai"
  | "tidak_hadir"
  | "menunggu_laporan"
  | "laporan_dikembalikan"
  | "menunggu_verifikasi"
  | "terverifikasi";

export const PHASE_LABEL: Record<SessionPhase, string> = {
  batal: "Batal",
  terjadwal: "Terjadwal",
  absen_dibuka: "Absen dibuka",
  belum_hadir: "Belum hadir",
  hadir: "Hadir",
  live: "Live",
  selesai: "Selesai",
  tidak_hadir: "Tidak hadir",
  menunggu_laporan: "Menunggu laporan",
  laporan_dikembalikan: "Laporan dikembalikan",
  menunggu_verifikasi: "Menunggu verifikasi",
  terverifikasi: "Terverifikasi",
};

/** Nada warna status: merah hanya untuk Live/kosong/gagal, hijau beres, kuning perlu dicek. */
export const PHASE_TONE: Record<SessionPhase, "gray" | "green" | "red" | "amber" | "blue" | "violet"> = {
  batal: "gray",
  terjadwal: "blue",
  absen_dibuka: "blue",
  belum_hadir: "amber",
  hadir: "green",
  live: "red",
  selesai: "blue",
  tidak_hadir: "red",
  menunggu_laporan: "gray",
  laporan_dikembalikan: "amber",
  menunggu_verifikasi: "amber",
  terverifikasi: "green",
};

export const BELUM_HADIR_MENIT = 10;

type Sess = { mulai_at: string; selesai_at: string; status: string };
type Log = { jenis: string; aktif: boolean; status?: string };
type Report = { status: string } | undefined | null;

export type PhaseInput = {
  session: Sess;
  /** Log absen aktif milik penugasan yang dinilai (satu orang), atau gabungan host sesi itu. */
  logs: Log[];
  report?: Report;
  now?: Date;
  /** Pengaturan checkin_buka_menit (bawaan 30). */
  bukaMenit?: number;
};

export function sessionPhase({ session, logs, report, now = new Date(), bukaMenit = 30 }: PhaseInput): SessionPhase {
  if (session.status === "batal") return "batal";
  const t = now.getTime();
  const mulai = new Date(session.mulai_at).getTime();
  const selesai = new Date(session.selesai_at).getTime();
  const valid = logs.filter((l) => l.aktif && l.status !== "ditolak");
  const masuk = valid.some((l) => l.jenis === "masuk");
  const pulang = valid.some((l) => l.jenis === "pulang");
  const ended = t >= selesai || session.status === "selesai";

  if (ended || pulang) {
    if (!masuk && ended) return report && report.status !== "belum_diisi" ? reportPhase(report) : "tidak_hadir";
    if (!ended) return "selesai";
    return reportPhase(report);
  }
  if (masuk) return t >= mulai ? "live" : "hadir";
  if (t >= mulai - BELUM_HADIR_MENIT * 60_000) return "belum_hadir";
  if (t >= mulai - bukaMenit * 60_000) return "absen_dibuka";
  return "terjadwal";
}

function reportPhase(report: Report): SessionPhase {
  switch (report?.status) {
    case "diverifikasi":
      return "terverifikasi";
    case "diajukan":
      return "menunggu_verifikasi";
    case "dikembalikan":
      return "laporan_dikembalikan";
    default:
      return "menunggu_laporan";
  }
}

/** Menit menuju jam mulai (negatif = sudah lewat). */
export function minutesUntil(iso: string, now = new Date()) {
  return Math.round((new Date(iso).getTime() - now.getTime()) / 60_000);
}

/**
 * Tombol utama per tahap (Brief UI/UX bagian 12), untuk Host dan OP.
 * `href` diisi pemanggil; di sini hanya teks dan apakah aktif.
 */
export function primaryAction(phase: SessionPhase, peran: "host" | "op", opts: { mulai_at: string; bukaMenit?: number; now?: Date }) {
  const late = new Date(opts.mulai_at).getTime() < (opts.now ?? new Date()).getTime();
  switch (phase) {
    case "terjadwal": {
      const buka = new Date(new Date(opts.mulai_at).getTime() - (opts.bukaMenit ?? 30) * 60_000);
      const jam = buka.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).replace(":", ".");
      // Spesifikasi C1: tidak ada lagi checklist kesiapan sebelum live, untuk host maupun OP.
      void peran;
      return { label: `Dibuka ${jam}`, kind: "masuk" as const, enabled: false };
    }
    case "absen_dibuka":
    case "belum_hadir":
      return { label: late ? "Absen masuk (terlambat)" : "Absen masuk", kind: "masuk" as const, enabled: true };
    case "hadir":
    case "live":
      return { label: "Absen pulang", kind: "pulang" as const, enabled: true };
    case "menunggu_laporan":
      return peran === "op" ? { label: "Isi laporan", kind: "laporan" as const, enabled: true } : { label: "Lihat sesi berikutnya", kind: "berikutnya" as const, enabled: true };
    case "laporan_dikembalikan":
      return peran === "op" ? { label: "Perbaiki laporan", kind: "laporan" as const, enabled: true } : null;
    default:
      return null;
  }
}
