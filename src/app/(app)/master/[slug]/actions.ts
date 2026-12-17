"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { masterBySlug, removeMaster, saveMaster, toggleActive } from "@/lib/domain/master";

function cfgOf(fd: FormData) {
  const cfg = masterBySlug(str(fd, "_slug"));
  if (!cfg) throw new Error("Jenis data tidak dikenal.");
  return cfg;
}

export const saveMasterAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const cfg = cfgOf(fd);
  const id = str(fd, "_id") || null;
  await saveMaster(u, cfg, id, fd, await actorOf(u));
  revalidatePath(`/master/${cfg.slug}`);
  revalidatePath("/master");
  return { ok: true, message: id ? "Perubahan disimpan." : "Data ditambahkan.", redirect: `/master/${cfg.slug}` };
});

export const removeMasterAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const cfg = cfgOf(fd);
  await removeMaster(u, cfg, str(fd, "_id"), await actorOf(u));
  revalidatePath(`/master/${cfg.slug}`);
  return { ok: true, message: "Data dihapus.", redirect: `/master/${cfg.slug}` };
});

export const toggleActiveAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const cfg = cfgOf(fd);
  await toggleActive(u, cfg, str(fd, "_id"), await actorOf(u));
  revalidatePath(`/master/${cfg.slug}`);
  return { ok: true };
});
