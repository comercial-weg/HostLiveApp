"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { bootstrap } from "@/lib/bootstrap";
import { loadInitialData } from "@/lib/domain/initial-data";
import { can } from "@/lib/rbac";
import { safe } from "@/lib/action";

export const bootstrapAction = safe(async () => {
  const u = await requireUser();
  if (!can(u, "master", "K")) return { ok: false, error: "Hanya Super Admin." };
  const r = await bootstrap();
  revalidatePath("/master");
  const parts = [
    r.created.length ? `Tab baru: ${r.created.join(", ")}` : "Semua tab sudah ada.",
    r.updated.length ? `Header diperbarui: ${r.updated.join(", ")}` : "",
    r.rolesAdded ? `${r.rolesAdded} peran ditambahkan.` : "",
    r.brandsMigrated ? `${r.brandsMigrated} brand dipindahkan ke kategori Womenswear/Menswear (mode alkes dihapus).` : "",
  ].filter(Boolean);
  return { ok: true, message: parts.join("\n") };
});

export const initialDataAction = safe(async () => {
  const u = await requireUser();
  if (!can(u, "master", "K")) return { ok: false, error: "Hanya Super Admin." };
  await bootstrap();
  const r = await loadInitialData({ id: u.id });
  revalidatePath("/master");
  const ringkas = Object.entries(r.dibuat).map(([k, n]) => `${n} ${k}`).join(", ");
  return {
    ok: true,
    message: `${ringkas ? `Dibuat: ${ringkas}.` : "Semua data awal sudah ada, tidak ada yang ditambahkan."}\n\nPerlu dilengkapi:\n• ${r.catatan.join("\n• ")}`,
  };
});
