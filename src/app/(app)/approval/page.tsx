import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canApprove } from "@/lib/nav";
import { loadLookups } from "@/lib/domain/common";
import { loadQueue } from "@/lib/domain/queue";
import { Card, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Pusat approval (Brief UI/UX F7): satu daftar untuk jadwal, izin/tukar,
 * catatan manual, dan pembayaran yang menunggu akun ini.
 */
export default async function ApprovalPage() {
  const u = await requireUser();
  if (!canApprove(u)) redirect("/?ditolak=1");
  const L = await loadLookups();
  const items = (await loadQueue(u, L)).filter((q) => q.approval);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Approval" desc="Semua permintaan yang menunggu keputusan Anda, paling mendesak di atas." />
      <Card title={`Menunggu · ${items.length}`}>
        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Tidak ada permintaan yang menunggu Anda.</p>
        ) : (
          <ul className="space-y-2">
            {items.map((q) => (
              <li key={q.key}>
                <Link prefetch={false} href={q.href} className="flex min-h-[60px] items-center gap-3 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{q.title}</span>
                    <span className="block truncate text-xs text-slate-500">{q.sub}</span>
                  </span>
                  <span className="text-sm font-semibold text-link">{q.action}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
