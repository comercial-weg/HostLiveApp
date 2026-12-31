import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { parseAlasan } from "@/lib/domain/adjustment";
import { loadLookups } from "@/lib/domain/common";
import { can, hasRole } from "@/lib/rbac";
import { fmtDate, todayWib, addDays } from "@/lib/time";
import { Card, PageHeader, StatusBadge, Table, Td, chip, chipRow, rupiah } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Spesifikasi FN5: transport dan makan karyawan pada tanggal Payday/Twindate. Satu pengajuan per
 * tanggal (dobel ditolak saat diajukan). Yang disetujui otomatis masuk periode bayar karyawan.
 */
export default async function FinanceTransportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  // Daftar klaim semua orang hanya untuk pengelola; host/OP melihat klaimnya sendiri di menu Pengajuan.
  if (!can(u, "adjustment") || !hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr")) redirect("/");
  const status = ["diajukan", "disetujui", "ditolak"].includes(sp.status ?? "") ? sp.status! : "";
  const [adj, L] = await Promise.all([all("adjustments"), loadLookups()]);
  const dari = addDays(todayWib(), -120);
  const rows = adj
    .filter((a) => a.jenis === "transport_payday" && !a.deleted_at && (!status || a.status === status))
    .map((a) => ({ a, d: parseAlasan(a.alasan) }))
    .filter(({ a, d }) => (d.data.tanggal || a.created_at.slice(0, 10)) >= dari)
    .filter(({ a }) => u.brandIds === "all" || L.brandsOf(a.user_id).some((b) => (u.brandIds as string[]).includes(b)))
    .sort((x, y) => (y.d.data.tanggal || "").localeCompare(x.d.data.tanggal || ""));
  const total = rows.filter(({ a }) => a.status === "disetujui").reduce((s, { a }) => s + (a.nilai_rupiah ?? 0), 0);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Transport & makan"
        desc="Pengajuan transport dan makan host karyawan di tanggal Payday/Twindate (120 hari terakhir). Satu pengajuan per tanggal; yang disetujui masuk periode bayar karyawan."
      />
      <nav className={chipRow}>
        {[["", "Semua"], ["diajukan", "Menunggu"], ["disetujui", "Disetujui"], ["ditolak", "Ditolak"]].map(([k, l]) => (
          <Link key={k} prefetch={false} href={k ? `/finance/transport?status=${k}` : "/finance/transport"} className={chip(status === k)}>{l}</Link>
        ))}
      </nav>
      <Card title={`${rows.length} pengajuan · disetujui ${rupiah(total)}`}>
        <Table head={["Tanggal", "Nama", "Transport", "Makan", "Total", "Status", ""]} empty={!rows.length}>
          {rows.map(({ a, d }) => (
            <tr key={a.id}>
              <Td>{d.data.tanggal ? fmtDate(d.data.tanggal) : "-"}</Td>
              <Td className="font-medium">{L.userName(a.user_id)}</Td>
              <Td className="tabular-nums">{rupiah(Number(d.data.transport) || 0)}</Td>
              <Td className="tabular-nums">{rupiah(Number(d.data.makan) || 0)}</Td>
              <Td className="tabular-nums font-semibold">{rupiah(a.nilai_rupiah ?? 0)}</Td>
              <Td><StatusBadge status={a.status} /></Td>
              <Td><Link prefetch={false} className="text-link hover:underline" href={a.status === "diajukan" ? "/approval" : `/penyesuaian?orang=${a.user_id}`}>{a.status === "diajukan" ? "Putuskan" : "Lihat"}</Link></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
