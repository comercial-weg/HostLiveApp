import { currentUser } from "@/lib/auth";
import { COLUMNS, ImportKind, templateWorkbook } from "@/lib/domain/importer";
import { can, hasRole } from "@/lib/rbac";

export async function GET(_req: Request, ctx: { params: Promise<{ jenis: string }> }) {
  const u = await currentUser();
  if (!u) return new Response("Unauthorized", { status: 401 });
  const { jenis } = await ctx.params;
  if (!(jenis in COLUMNS)) return new Response("Not found", { status: 404 });
  if (!can(u, "master", "K") && !(jenis === "produk" && hasRole(u, "brand_approval"))) {
    return new Response("Forbidden", { status: 403 });
  }
  const buf = templateWorkbook(jenis as ImportKind);
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="template-impor-${jenis}.xlsx"`,
    },
  });
}
