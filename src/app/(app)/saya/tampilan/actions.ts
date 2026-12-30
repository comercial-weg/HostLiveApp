"use server";
import { requireUser, setThemeCookie } from "@/lib/auth";
import { update } from "@/lib/db";
import { normalizeTheme } from "@/lib/theme";

/** Simpan tema di akun (berlaku di semua perangkat) dan di perangkat ini. */
export async function setThemeAction(tema: string) {
  const u = await requireUser();
  const t = normalizeTheme(tema);
  await setThemeCookie(t);
  await update("users", u.id, { tema: t }, { id: u.id, ip: "" });
  return { ok: true as const, tema: t };
}
