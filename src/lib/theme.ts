/**
 * Tema pilihan pengguna (Brief UI/UX bagian 5A–5C). Warna ditulis sebagai
 * variabel CSS per `data-theme` di globals.css; komponen memakai kelas
 * token (bg-primary, text-link, bg-soft, …), bukan kode warna.
 * Tema tidak memengaruhi PDF, Excel, cetak, dan kop dokumen.
 */
export const THEMES = [
  { kode: "standar", nama: "Standar", ket: "Ungu, tema awal", swatch: ["#4F39F6", "#EEF2FF", "#3730A3"] },
  { kode: "pink", nama: "Pink pastel", ket: "Lembut dan hangat", swatch: ["#F9A8D4", "#FCE7F3", "#9D174D"] },
  { kode: "biru", nama: "Biru pastel", ket: "Tenang dan bersih", swatch: ["#93C5FD", "#DBEAFE", "#1D4ED8"] },
  { kode: "mono", nama: "Monokrom", ket: "Hitam, putih, abu-abu", swatch: ["#18181B", "#E4E4E7", "#FAFAFA"] },
] as const;

export type ThemeCode = (typeof THEMES)[number]["kode"];
export const THEME_COOKIE = "hl_tema";

export function normalizeTheme(v: string | null | undefined): ThemeCode {
  return (THEMES.find((t) => t.kode === v)?.kode ?? "standar") as ThemeCode;
}
