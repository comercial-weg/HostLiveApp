/**
 * Matriks hak akses dari PRD.
 * K = kelola · S = setujui · V = verifikasi · I = isi milik sendiri ·
 * L = lihat · O = lihat milik sendiri (L* di PRD) · B = khusus brand-nya
 */
export const ROLE_CODES = [
  "super_admin",
  "manager",
  "brand_approval",
  "koordinator",
  "host_inhouse",
  "host_freelance",
  "op_inhouse",
  "op_freelance",
  "finance",
  "hr",
  "signatory",
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const ROLE_NAMES: Record<RoleCode, string> = {
  super_admin: "Super Admin",
  manager: "Manager Commercial",
  brand_approval: "Brand Approval",
  koordinator: "Koordinator Host Live",
  host_inhouse: "Host In-house",
  host_freelance: "Host Freelance",
  op_inhouse: "OP In-house",
  op_freelance: "OP Freelance",
  finance: "Finance",
  hr: "HR",
  signatory: "Penandatangan",
};

export type Feature =
  | "master"
  | "tarif"
  | "rekrutmen"
  | "onboarding"
  | "jadwal"
  | "slot_kosong"
  | "pengajuan"
  | "absensi"
  | "checklist"
  | "tracker"
  | "dashboard"
  | "performa"
  | "leaderboard"
  | "knowledge"
  | "fee_host"
  | "slip_op"
  | "lembur"
  | "adjustment"
  | "audit"
  | "pembayaran_approval";

type Matrix = Record<Feature, Partial<Record<RoleCode, string>>>;

const HOST_OP = ["host_inhouse", "host_freelance", "op_inhouse", "op_freelance"] as const;
const each = (codes: readonly RoleCode[], v: string) =>
  Object.fromEntries(codes.map((c) => [c, v])) as Partial<Record<RoleCode, string>>;

export const MATRIX: Matrix = {
  master: { super_admin: "K", manager: "L", koordinator: "L", hr: "L" },
  tarif: { super_admin: "K", manager: "LS", koordinator: "L", finance: "L" },
  rekrutmen: { super_admin: "K", manager: "L", brand_approval: "SB", koordinator: "K", hr: "K" },
  onboarding: { super_admin: "K", manager: "L", brand_approval: "KB", koordinator: "K", ...each(HOST_OP, "I"), hr: "L" },
  jadwal: { super_admin: "K", manager: "L", brand_approval: "SB", koordinator: "K", ...each(HOST_OP, "O") },
  slot_kosong: { super_admin: "K", manager: "L", brand_approval: "SB", koordinator: "K" },
  pengajuan: { super_admin: "K", manager: "L", brand_approval: "LB", koordinator: "S", ...each(HOST_OP, "I"), hr: "L" },
  absensi: { super_admin: "K", manager: "L", brand_approval: "LB", koordinator: "VM", ...each(HOST_OP, "I"), finance: "L", hr: "L" },
  checklist: { super_admin: "K", manager: "L", brand_approval: "LB", koordinator: "V", ...each(HOST_OP, "I") },
  tracker: { super_admin: "K", manager: "L", brand_approval: "LB", koordinator: "V", ...each(HOST_OP, "I") },
  dashboard: { super_admin: "L", manager: "L", brand_approval: "LB", koordinator: "L", ...each(HOST_OP, "O") },
  performa: { super_admin: "L", manager: "L", brand_approval: "LB", koordinator: "L", ...each(HOST_OP, "O"), hr: "L" },
  leaderboard: { super_admin: "L", manager: "L", brand_approval: "L", koordinator: "L", ...each(HOST_OP, "L") },
  knowledge: { super_admin: "K", manager: "L", brand_approval: "KB", koordinator: "K", ...each(HOST_OP, "L"), hr: "L" },
  fee_host: { super_admin: "K", manager: "S", brand_approval: "LB", koordinator: "K", host_freelance: "O", finance: "SP", hr: "L" },
  slip_op: { super_admin: "K", manager: "S", koordinator: "K", op_freelance: "O", finance: "SP", hr: "L" },
  lembur: { super_admin: "K", manager: "S", koordinator: "K", host_inhouse: "O", op_inhouse: "O", finance: "L", hr: "L" },
  adjustment: { super_admin: "K", manager: "S", brand_approval: "SB", koordinator: "K", ...each(HOST_OP, "I"), finance: "L", hr: "L" },
  audit: { super_admin: "L", manager: "L" },
  pembayaran_approval: { signatory: "S", manager: "S", super_admin: "K" },
};

export type SessionUser = {
  id: string;
  nama: string;
  roles: RoleCode[];
  /** Brand yang boleh diakses; "all" untuk peran lintas brand. */
  brandIds: string[] | "all";
};

const ALL_BRAND_ROLES: RoleCode[] = ["super_admin", "manager", "koordinator", "finance", "hr"];

export function brandScope(roles: RoleCode[], accessBrandIds: string[]): string[] | "all" {
  return roles.some((r) => ALL_BRAND_ROLES.includes(r)) ? "all" : accessBrandIds;
}

/** Gabungan huruf akses dari semua peran user untuk satu fitur. */
export function accessOf(user: Pick<SessionUser, "roles">, feature: Feature): string {
  return user.roles.map((r) => MATRIX[feature][r] ?? "").join("");
}

export function can(user: Pick<SessionUser, "roles">, feature: Feature, level: string = "L"): boolean {
  const a = accessOf(user, feature);
  if (!a) return false;
  if (level === "L") return /[KSVLOI]/.test(a);
  if (level === "O") return /[KSVLOI]/.test(a);
  return a.includes(level) || (level !== "K" && a.includes("K"));
}

export function hasRole(user: Pick<SessionUser, "roles">, ...codes: RoleCode[]) {
  return user.roles.some((r) => codes.includes(r));
}

export function isHostOrOp(user: Pick<SessionUser, "roles">) {
  return hasRole(user, ...HOST_OP);
}

/** Hanya lihat milik sendiri (bukan pengelola). */
export function ownOnly(user: Pick<SessionUser, "roles">, feature: Feature) {
  const a = accessOf(user, feature);
  return !/[KSVL]/.test(a);
}

/** OP (tanpa peran pengelola) tidak boleh menerima data fee host — dibatasi di server. */
export function isOpOnly(user: Pick<SessionUser, "roles">) {
  return (
    hasRole(user, "op_inhouse", "op_freelance") &&
    !hasRole(user, "super_admin", "manager", "koordinator", "finance", "brand_approval", "hr")
  );
}

export function canSeeBrand(user: SessionUser, brandId: string) {
  return user.brandIds === "all" || user.brandIds.includes(brandId);
}

export function isManagerial(user: Pick<SessionUser, "roles">) {
  return hasRole(user, "super_admin", "manager", "koordinator", "brand_approval", "finance", "hr");
}
