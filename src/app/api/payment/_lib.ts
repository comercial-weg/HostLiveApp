import "server-only";
import { currentUser } from "@/lib/auth";
import { SessionUser, canSeeBrand, hasRole, isOpOnly } from "@/lib/rbac";
import { PAYMENT_ROLES, isBrandApprovalOnly, isSignatoryOnly } from "@/lib/domain/payment";
import { all } from "@/lib/db";

export class HttpError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

/** Pengguna menu pembayaran (bukan OP), opsional dibatasi brand. */
export async function paymentUser(brandId?: string, requestId?: string): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) throw new HttpError(401, "Silakan login");
  if (isOpOnly(u) || !hasRole(u, ...PAYMENT_ROLES)) throw new HttpError(403, "Tidak punya akses");
  // Penandatangan yang tercantum di rantai persetujuan selalu boleh membuka dokumen pengajuan itu.
  const signer = !!requestId && (await all("payment_approvals")).some((a) => a.request_id === requestId && a.user_id === u.id);
  if (signer) return u;
  // Penandatangan murni hanya dokumen di rantainya. Brand Approval tidak membuka dokumen
  // pengajuan/rekap utuh karena memuat fee OP dan lembur in-house (matriks: hanya fee host).
  if (isSignatoryOnly(u) || isBrandApprovalOnly(u)) throw new HttpError(403, "Dokumen ini di luar akses Anda");
  if (brandId && u.brandIds !== "all" && !canSeeBrand(u, brandId)) throw new HttpError(403, "Bukan brand Anda");
  return u;
}

export function handle(fn: () => Promise<Response>) {
  return fn().catch((e) => {
    if (e instanceof HttpError) return new Response(e.message, { status: e.status });
    console.error(e);
    return new Response(e instanceof Error ? e.message : "Galat", { status: 500 });
  });
}

export const PERAN_TTD: Record<string, string> = {
  diajukan: "Diajukan Oleh",
  disetujui: "Disetujui Oleh",
  diketahui: "Diketahui Oleh",
  dibuat: "Dibuat Oleh",
};
