import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { JWTPayload, SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { all, find, update, Actor } from "./db";
import { Feature, RoleCode, SessionUser, brandScope, can } from "./rbac";
import { THEME_COOKIE, normalizeTheme } from "./theme";

const COOKIE = "hl_session";
const MAX_AGE = 60 * 60 * 24 * 14;

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET belum diisi.");
  return new TextEncoder().encode(s ?? "dev-secret-ganti-di-produksi");
}

/** 08xx / +628xx / 628xx → 628xx */
export function normalizeWa(v: string) {
  const d = (v || "").replace(/[^\d]/g, "");
  if (!d) return "";
  if (d.startsWith("0")) return "62" + d.slice(1);
  if (d.startsWith("8")) return "62" + d;
  return d;
}

export async function hashPassword(p: string) {
  return bcrypt.hash(p, 10);
}

export async function verifyPassword(p: string, hash: string) {
  if (!hash) return false;
  return bcrypt.compare(p, hash);
}

/** Memuat peran dan akses brand terbaru dari database. */
export async function loadSessionUser(userId: string): Promise<SessionUser | null> {
  const u = await find("users", userId);
  if (!u || u.status === "keluar") return null;
  const [roles, userRoles, access] = await Promise.all([
    all("roles"),
    all("user_roles"),
    all("user_brand_access"),
  ]);
  const roleCodes = userRoles
    .filter((ur) => ur.user_id === userId)
    .map((ur) => roles.find((r) => r.id === ur.role_id)?.kode)
    .filter(Boolean) as RoleCode[];
  const brandIds = access.filter((a) => a.user_id === userId).map((a) => a.brand_id);
  return {
    id: u.id,
    nama: u.nama_panggilan || u.nama_lengkap,
    roles: roleCodes,
    brandIds: brandScope(roleCodes, brandIds),
  };
}

export async function login(identifier: string, password: string): Promise<SessionUser | null> {
  const id = identifier.trim().toLowerCase();
  const wa = normalizeWa(id);
  const users = await all("users", { fresh: true });
  const u = users.find(
    (x) => (x.email && x.email.toLowerCase() === id) || (wa && x.no_wa && normalizeWa(x.no_wa) === wa),
  );
  if (!u || u.status === "keluar") return null;
  if (!(await verifyPassword(password, u.password_hash))) return null;
  const su = await loadSessionUser(u.id);
  if (!su) return null;
  const ip = (await headers()).get("x-forwarded-for") ?? "";
  await update("users", u.id, { last_login: new Date().toISOString() }, { id: u.id, ip }, "login");
  // Peran ikut disimpan di token sebagai cadangan saat database sedang tidak bisa dibaca.
  const token = await new SignJWT({ sub: u.id, nama: su.nama, roles: su.roles, brandIds: su.brandIds })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: MAX_AGE,
    path: "/",
  });
  // Tema tersimpan di akun ikut dibawa ke perangkat ini (HP dan laptop sama).
  await setThemeCookie(u.tema);
  return su;
}

export async function setThemeCookie(tema: string | null | undefined) {
  (await cookies()).set(THEME_COOKIE, normalizeTheme(tema), { sameSite: "lax", maxAge: 365 * 24 * 3600, path: "/" });
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}

/**
 * Pengguna yang sedang login. Token tidak valid → null (ke halaman login).
 * Database gagal dibaca (kuota/jaringan) → pakai peran yang tersimpan di token,
 * jadi pengguna tidak terlempar ke login hanya karena Google sedang sibuk.
 */
export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, secret()));
  } catch {
    return null;
  }
  if (!payload.sub) return null;
  try {
    return await loadSessionUser(payload.sub);
  } catch (e) {
    const p = payload as JWTPayload & { nama?: string; roles?: RoleCode[]; brandIds?: string[] | "all" };
    if (Array.isArray(p.roles)) {
      console.warn("[auth] database tidak terbaca, memakai sesi dari token:", (e as Error)?.message);
      return { id: payload.sub, nama: p.nama ?? "", roles: p.roles, brandIds: p.brandIds as SessionUser["brandIds"] };
    }
    throw e;
  }
}

/** Wajib login; opsional wajib akses fitur. Akses langsung lewat URL tanpa hak ditolak. */
export async function requireUser(feature?: Feature, level = "L"): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) redirect("/login");
  if (feature && !can(u, feature, level)) redirect("/?ditolak=1");
  return u;
}

export async function actorOf(u: SessionUser): Promise<Actor> {
  const ip = (await headers()).get("x-forwarded-for") ?? "";
  return { id: u.id, ip };
}

export class ForbiddenError extends Error {
  constructor(msg = "Anda tidak punya akses untuk tindakan ini.") {
    super(msg);
  }
}

export function assertCan(u: SessionUser, feature: Feature, level = "L") {
  if (!can(u, feature, level)) throw new ForbiddenError();
}
