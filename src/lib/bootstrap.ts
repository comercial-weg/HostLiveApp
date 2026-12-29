import "server-only";
import { all, ensureSchema, insertMany, update } from "./db";
import { kategoriBaru } from "./domain/master";
import { ROLE_CODES, ROLE_NAMES } from "./rbac";

/** Membuat tab dan header yang belum ada, lalu mengisi daftar peran (kode sistem). */
export async function bootstrap() {
  const schema = await ensureSchema();
  const roles = await all("roles", { fresh: true });
  const missing = ROLE_CODES.filter((c) => !roles.some((r) => r.kode === c));
  await insertMany("roles", missing.map((kode) => ({ kode, nama: ROLE_NAMES[kode] })), null);
  const brandsMigrated = await migrateBrands();
  return { ...schema, rolesAdded: missing.length, brandsMigrated };
}

/**
 * Revisi #16–17: kategori brand hanya Womenswear/Menswear (kategori lama selain
 * menswear dipetakan ke womenswear, mis. Boonaboo), dan mode kepatuhan alkes dihapus.
 * Aman diulang: brand yang sudah sesuai tidak ditulis.
 */
async function migrateBrands() {
  const brands = await all("brands", { fresh: true });
  let n = 0;
  for (const b of brands) {
    const kategori = kategoriBaru(b.kategori);
    if (b.kategori === kategori && !b.mode_kepatuhan) continue;
    await update("brands", b.id, { kategori, mode_kepatuhan: "" }, null);
    n++;
  }
  return n;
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
