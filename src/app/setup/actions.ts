"use server";
import { redirect } from "next/navigation";
import { all, insert } from "@/lib/db";
import { bootstrap, needsSetup } from "@/lib/bootstrap";
import { hashPassword, login, normalizeWa } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";

export const setupAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  if (process.env.VERCEL && !process.env.SETUP_TOKEN) {
    return { ok: false, error: "SETUP_TOKEN belum diisi di Environment Variables Vercel." };
  }
  if (process.env.SETUP_TOKEN && str(fd, "token") !== process.env.SETUP_TOKEN) {
    return { ok: false, error: "Kode setup salah." };
  }
  // Cek dulu sebelum menulis skema, supaya /setup yang sudah selesai tidak menghabiskan kuota.
  if (!(await needsSetup().catch(() => true))) return { ok: false, error: "Setup sudah pernah dilakukan." };
  await bootstrap();
  if (!(await needsSetup())) return { ok: false, error: "Setup sudah pernah dilakukan." };
  const password = str(fd, "password");
  if (password.length < 8) return { ok: false, error: "Password minimal 8 karakter." };
  const user = await insert(
    "users",
    {
      nama_lengkap: str(fd, "nama"),
      nama_panggilan: str(fd, "nama").split(" ")[0],
      no_wa: normalizeWa(str(fd, "no_wa")),
      email: str(fd, "email").toLowerCase(),
      password_hash: await hashPassword(password),
      status: "aktif",
    },
    null,
  );
  const role = (await all("roles", { fresh: true })).find((r) => r.kode === "super_admin")!;
  await insert("user_roles", { user_id: user.id, role_id: role.id }, null);
  await login(str(fd, "no_wa"), password);
  // Redirect langsung dari server action; jangan biarkan halaman /setup
  // dirender ulang (ia sendiri mengalihkan ke /login setelah setup selesai).
  redirect("/master");
});
