"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ImportKind, ImportResult, runImport } from "@/lib/domain/importer";

export type ImportState = { ok: boolean; error?: string; result?: ImportResult } | null;

export async function importAction(_p: ImportState, fd: FormData): Promise<ImportState> {
  try {
    const u = await requireUser();
    const kind = String(fd.get("jenis")) as ImportKind;
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Pilih file Excel terlebih dahulu." };
    if (file.size > 5 * 1024 * 1024) return { ok: false, error: "File maksimal 5 MB." };
    const dryRun = String(fd.get("mode")) !== "impor";
    const result = await runImport(u, kind, Buffer.from(await file.arrayBuffer()), file.name, dryRun, await actorOf(u));
    if (!dryRun) {
      revalidatePath("/master/import");
      revalidatePath(kind === "akun" ? "/master/users" : "/master/products");
    }
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
