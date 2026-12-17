"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { all, updateWhere } from "@/lib/db";
import { markRead } from "@/lib/notify";
import { ActionResult, safe, str } from "@/lib/action";

export const markReadAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await markRead(u.id, str(fd, "id"));
  revalidatePath("/notifikasi");
  revalidatePath("/", "layout");
  const link = str(fd, "link");
  return { ok: true, redirect: link || undefined };
});

export const markAllReadAction = safe(async () => {
  const u = await requireUser();
  const ids = (await all("notifications", { fresh: true }))
    .filter((n) => n.user_id === u.id && n.kanal === "aplikasi" && n.status !== "dibaca")
    .map((n) => n.id);
  const now = new Date().toISOString();
  await updateWhere("notifications", ids, (n) => (n.user_id === u.id ? { status: "dibaca", dibaca_at: now } : null), { id: u.id });
  revalidatePath("/notifikasi");
  revalidatePath("/", "layout");
  return { ok: true, message: `${ids.length} notifikasi ditandai dibaca.` };
});
