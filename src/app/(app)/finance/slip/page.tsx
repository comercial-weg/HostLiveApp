import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadCtx, itemMeta, latestRequests } from "@/lib/domain/payment";
import { tahapPeriode } from "@/lib/domain/payment-tahap";
import type { Item } from "@/lib/domain/payment";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { fmtDate } from "@/lib/time";
import { Card, PageHeader, Table, Td, chip, chipRow, rupiah } from "@/components/ui";
import { TahapBadge } from "@/components/tahap-bayar";

export const dynamic = "force-dynamic";

/** Spesifikasi FN7: slip per host, riwayat pembayaran, dan rekap yang bisa diunduh. */
export default async function FinanceSlipPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "manager", "koordinator", "finance")) redirect("/");
  const [periods, items, requests, c] = await Promise.all([all("payment_periods"), all("payment_items"), all("payment_requests"), loadCtx()]);
  const sorted = periods.filter((p) => !p.deleted_at).sort((a, b) => b.tgl_mulai.localeCompare(a.tgl_mulai));
  const p = sorted.find((x) => x.id === sp.periode) ?? sorted[0];
  const its = p ? (items as Item[]).filter((i) => i.period_id === p.id && !i.batal && (u.brandIds === "all" || canSeeBrand(u, itemMeta(i, c, p).brand_id))) : [];
  const perUser = new Map<string, number>();
  for (const i of its) perUser.set(i.user_id, (perUser.get(i.user_id) ?? 0) + (i.nominal ?? 0));
  const reqs = p ? latestRequests(requests, p.id) : [];
  const rows = [...perUser].sort((a, b) => c.L.userName(a[0]).localeCompare(c.L.userName(b[0])));
  return (
    <div className="space-y-4">
      <PageHeader title="Slip & unduhan" desc="Slip per orang dan file rekap per pengajuan. Host melihat slipnya sendiri setelah pembayaran dicatat." />
      <nav className={chipRow} aria-label="Periode">
        {sorted.slice(0, 12).map((x) => (
          <Link key={x.id} prefetch={false} href={`/finance/slip?periode=${x.id}`} className={chip(x.id === p?.id)}>
            {fmtDate(x.tgl_mulai)}–{fmtDate(x.tgl_selesai)} · {x.jenis === "bulanan_lembur" ? "Karyawan" : "Freelance"}
          </Link>
        ))}
      </nav>
      {!p ? (
        <Card><p className="text-sm text-slate-500">Belum ada periode pembayaran.</p></Card>
      ) : (
        <>
          <Card title="Rekap periode" actions={<TahapBadge tahap={tahapPeriode(p, reqs)} />}>
            <div className="flex flex-wrap gap-2">
              {reqs.map((r) => (
                <a key={r.id} className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-sm hover:bg-slate-50" href={`/api/payment/excel/${r.id}`}>
                  Excel {r.nomor_dokumen.split("/").slice(-1)[0]} · {rupiah(r.total)}
                </a>
              ))}
              {!reqs.length && <p className="text-sm text-slate-500">Belum diajukan; rekap bisa diunduh setelah koordinator mengajukan.</p>}
              <Link prefetch={false} className="inline-flex min-h-10 items-center rounded-lg px-3 text-sm text-link hover:underline" href={`/pembayaran/${p.id}`}>Buka rincian periode →</Link>
            </div>
          </Card>
          <Card title={`Slip per orang (${rows.length})`}>
            <Table head={["Nama", "Total", ""]} empty={!rows.length}>
              {rows.map(([uid, total]) => (
                <tr key={uid}>
                  <Td className="font-medium">{c.L.userName(uid)}</Td>
                  <Td className="tabular-nums">{rupiah(total)}</Td>
                  <Td><a className="text-link hover:underline" href={`/api/payment/slip/${p.id}/${uid}`} target="_blank">Slip PDF</a></Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
