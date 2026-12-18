import "server-only";
import { all, ensureSchema, insertMany } from "./db";
import { ROLE_CODES, ROLE_NAMES } from "./rbac";

/** Membuat tab dan header yang belum ada, lalu mengisi daftar peran (kode sistem). */
export async function bootstrap() {
  const schema = await ensureSchema();
  const roles = await all("roles", { fresh: true });
  const missing = ROLE_CODES.filter((c) => !roles.some((r) => r.kode === c));
  await insertMany("roles", missing.map((kode) => ({ kode, nama: ROLE_NAMES[kode] })), null);
  return { ...schema, rolesAdded: missing.length };
}

const g = globalThis as unknown as { __hlSetupDone?: boolean };

/**
 * true hanya jika spreadsheet berhasil dibaca dan belum ada satu pun akun.
 * Galat baca (misalnya kuota) dilempar, bukan dianggap "belum setup".
 * Sekali terbukti sudah setup, hasilnya diingat selama proses server hidup.
 */
export async function needsSetup() {
  if (g.__hlSetupDone) return false;
  const users = await all("users", { includeDeleted: true });
  if (users.length) g.__hlSetupDone = true;
  return users.length === 0;
}
