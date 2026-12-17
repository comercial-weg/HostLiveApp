"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { bootstrap } from "@/lib/bootstrap";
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
  ].filter(Boolean);
  return { ok: true, message: parts.join("\n") };
});
