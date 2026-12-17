import "server-only";
import { all, Row } from "../db";
import { RoleCode, SessionUser, canSeeBrand } from "../rbac";
import { fmtDate, fmtRange } from "../time";

/**
 * Helper bersama untuk semua modul. Kontrak status antarmodul:
 *
 * session_assignments
 *   status: dijadwalkan → dikonfirmasi → hadir | terlambat (saat check-in)
 *           | tidak_hadir | diganti | batal
 *   durasi_bayar_menit: dihitung saat check-out = irisan [jadwal] ∩ [check-in, check-out]
 *           (terlambat dan pulang awal memotong); Koordinator bisa mengecualikan.
 *   terverifikasi: true setelah Koordinator menyetujui absensi.
 * attendance_logs: satu "masuk" dan satu "pulang" aktif (aktif = true) per penugasan.
 * live_reports.status: belum_diisi → draf → diajukan → diverifikasi | dikembalikan.
 *
 * Syarat item bayar (aturan integritas 6): penugasan hadir/terlambat, terverifikasi,
 * absen pulang aktif tidak ditolak, dan laporan sesi diverifikasi. Selain itu lewat M9.
 */

export type Lookups = Awaited<ReturnType<typeof loadLookups>>;

export async function loadLookups() {
  const [brands, platforms, studios, users, roles, userRoles, profiles, access] = await Promise.all([
    all("brands"),
    all("platforms"),
    all("studios"),
    all("users"),
    all("roles"),
    all("user_roles"),
    all("worker_profiles"),
    all("user_brand_access"),
  ]);
  const brand = new Map(brands.map((b) => [b.id, b]));
  const platform = new Map(platforms.map((p) => [p.id, p]));
  const studio = new Map(studios.map((s) => [s.id, s]));
  const user = new Map(users.map((u) => [u.id, u]));
  const profile = new Map(profiles.map((p) => [p.user_id, p]));
  const roleById = new Map(roles.map((r) => [r.id, r.kode as RoleCode]));
  const rolesOf = (userId: string) =>
    userRoles.filter((ur) => ur.user_id === userId).map((ur) => roleById.get(ur.role_id)).filter(Boolean) as RoleCode[];
  const brandsOf = (userId: string) => access.filter((a) => a.user_id === userId).map((a) => a.brand_id);
  const schedulableBrandsOf = (userId: string) =>
    access.filter((a) => a.user_id === userId && a.boleh_dijadwalkan).map((a) => a.brand_id);
  return {
    brands, platforms, studios, users, profiles, access,
    brand, platform, studio, user, profile, rolesOf, brandsOf, schedulableBrandsOf,
    userName: (id: string) => {
      const u = user.get(id);
      return u ? u.nama_panggilan || u.nama_lengkap : "-";
    },
    brandName: (id: string) => brand.get(id)?.nama ?? "-",
    platformName: (id: string) => platform.get(id)?.nama ?? "-",
    studioName: (id: string) => studio.get(id)?.nama ?? "-",
  };
}

/** "Heylocal · Shopee · 17 Des 2026 13.00–15.00" */
export function sessionLabel(s: Row<"live_sessions">, L: Lookups, withDate = true) {
  return [L.brandName(s.brand_id), L.platformName(s.platform_id), (withDate ? fmtDate(s.tanggal) + " " : "") + fmtRange(s.mulai_at, s.selesai_at)].join(" · ");
}

/** Nomor sesi dalam hari itu per brand+platform ("Sesi 2"). */
export function sessionNumber(s: Row<"live_sessions">, sameDay: Row<"live_sessions">[]) {
  const list = sameDay
    .filter((x) => x.brand_id === s.brand_id && x.platform_id === s.platform_id && x.tanggal === s.tanggal)
    .sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
  return list.findIndex((x) => x.id === s.id) + 1;
}

export function scopeByBrand<T extends { brand_id: string }>(u: SessionUser, rows: T[]) {
  return u.brandIds === "all" ? rows : rows.filter((r) => canSeeBrand(u, r.brand_id));
}

export function sessionMinutes(s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at">) {
  return Math.round((new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 60_000);
}

/** Jenis pekerja dari profil (host/op, freelance/inhouse), dengan cadangan dari peran. */
export function workerKind(userId: string, L: Lookups, peran?: string) {
  const p = L.profile.get(userId);
  const roles = L.rolesOf(userId);
  const jenis = (peran || p?.jenis || (roles.some((r) => r.startsWith("op_")) ? "op" : "host")) as "host" | "op";
  const status =
    (p?.status_kerja as "freelance" | "inhouse") ||
    (roles.includes(`${jenis}_inhouse` as RoleCode) ? "inhouse" : "freelance");
  return { jenis, status_kerja: status };
}

/** Jarak dua titik (meter), rumus haversine. */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart < bEnd && bStart < aEnd;
}

/** Nomor dokumen berurutan dari format pengaturan, misalnya PAY/{BRAND}/{YYYY}/{MM}/{SEQ}. */
export function formatNomor(fmt: string, existing: string[], vars: { brand?: string; date: string }) {
  const [y, m] = vars.date.split("-");
  const base = fmt
    .replace("{BRAND}", (vars.brand ?? "ALL").toUpperCase().replace(/\s+/g, ""))
    .replace("{YYYY}", y)
    .replace("{MM}", m);
  const prefix = base.split("{SEQ}")[0];
  const max = existing
    .filter((n) => n.startsWith(prefix))
    .map((n) => parseInt(n.slice(prefix.length), 10))
    .filter(Number.isFinite)
    .reduce((a, b) => Math.max(a, b), 0);
  return base.replace("{SEQ}", String(max + 1).padStart(3, "0"));
}
