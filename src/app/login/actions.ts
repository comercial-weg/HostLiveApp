"use server";
import { login } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";

export const loginAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await login(str(fd, "identifier"), str(fd, "password"));
  if (!u) return { ok: false, error: "Nomor/email atau password salah." };
  return { ok: true, redirect: "/" };
});
