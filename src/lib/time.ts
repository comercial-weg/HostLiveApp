/**
 * Semua waktu disimpan sebagai ISO (UTC) dan ditampilkan dalam WIB (UTC+7,
 * tanpa DST). Sesi yang melewati tengah malam dicatat di tanggal mulainya.
 */
export const WIB_OFFSET_MIN = 7 * 60;
export const TZ = "Asia/Jakarta";

/** "2026-12-17" + "13:00" (WIB) → ISO UTC. */
export function wibToIso(date: string, time: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const utc = Date.UTC(y, m - 1, d, hh, mm) - WIB_OFFSET_MIN * 60_000;
  return new Date(utc).toISOString();
}

/** Rentang sesi; jam selesai ≤ jam mulai berarti melewati tengah malam. */
export function sessionRange(date: string, start: string, end: string) {
  const mulai = wibToIso(date, start);
  let selesai = wibToIso(date, end);
  if (selesai <= mulai) selesai = new Date(new Date(selesai).getTime() + 86_400_000).toISOString();
  return { mulai_at: mulai, selesai_at: selesai };
}

/** Bagian tanggal/jam WIB dari sebuah waktu. */
export function wibParts(iso: string | Date) {
  const t = (typeof iso === "string" ? new Date(iso) : iso).getTime() + WIB_OFFSET_MIN * 60_000;
  const d = new Date(t);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay(), // 0 = Minggu
    date: d.toISOString().slice(0, 10),
    time: d.toISOString().slice(11, 16),
  };
}

export function todayWib() {
  return wibParts(new Date()).date;
}

export function addDays(date: string, n: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Senin dari minggu yang memuat tanggal tersebut. */
export function mondayOf(date: string) {
  const d = new Date(date + "T00:00:00Z");
  const wd = d.getUTCDay();
  return addDays(date, wd === 0 ? -6 : 1 - wd);
}

export function minutesBetween(a: string, b: string) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000);
}

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const BULAN_PANJANG = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

export function namaHari(wd: number) {
  return HARI[wd];
}

export function fmtDate(isoOrDate: string, long = false) {
  if (!isoOrDate) return "-";
  const p = isoOrDate.length === 10 ? wibParts(isoOrDate + "T00:00:00+07:00") : wibParts(isoOrDate);
  return long
    ? `${HARI[p.weekday]}, ${p.day} ${BULAN_PANJANG[p.month - 1]} ${p.year}`
    : `${p.day} ${BULAN[p.month - 1]} ${p.year}`;
}

export function fmtTime(iso: string) {
  return iso ? wibParts(iso).time.replace(":", ".") : "-";
}

export function fmtDateTime(iso: string) {
  if (!iso) return "-";
  return `${fmtDate(iso)} ${fmtTime(iso)} WIB`;
}

export function fmtRange(mulai: string, selesai: string) {
  return `${fmtTime(mulai)}–${fmtTime(selesai)}`;
}

export function bulanPanjang(m: number) {
  return BULAN_PANJANG[m - 1];
}
