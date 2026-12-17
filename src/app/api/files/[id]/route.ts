import { currentUser } from "@/lib/auth";
import { canAccessFile } from "@/lib/file-access";
import { readFile } from "@/lib/storage";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await currentUser();
  if (!u) return new Response("Unauthorized", { status: 401 });
  const { id } = await ctx.params;
  if (!(await canAccessFile(u, `/api/files/${id}`))) return new Response("Forbidden", { status: 403 });
  const f = await readFile(id);
  if (!f) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(f.buf), {
    headers: { "content-type": f.mime, "cache-control": "private, max-age=86400" },
  });
}
