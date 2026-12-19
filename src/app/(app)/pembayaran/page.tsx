import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole, isOpOnly } from "@/lib/rbac";
import { fmtDate, todayWib } from "@/lib/time";
import { Badge, Card, Field, LinkBtn, PageHeader, StatusBadge, Table, Td, input, rupiah } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { createPeriodAction } from "./actions";
import { PAYMENT_ROLES, canManagePayment, latestRequests, loadCtx, nextPending, paymentScope, REQ_JENIS_LABEL } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";

export const dynamic = "force-dynamic";

export default async function PembayaranPage() {
  const u = await requireUser();
  if (isOpOnly(u) || !hasRole(u, ...PAYMENT_ROLES)) redirect("/?ditolak=1");
  const [periods, items, requests, approvals, ctx] = await Promise.all([
    all("payment_periods"),
    all("payment_items"),
    all("payment_requests"),
    all("payment_approvals"),
    loadCtx(),
  ]);
  const scope = paymentScope(u, ctx, approvals);
  const sorted = [...periods].filter((p) => scope.periodOk(p, requests)).sort((a, b) => b.tgl_mulai.localeCompare(a.tgl_mulai));
  const periodById = new Map(periods.map((p) => [p.id, p]));
  const totalOf = (pid: string) =>
    (items as Item[])
      .filter((i) => i.period_id === pid && !i.batal)
      .filter((i) => scope.itemOk(i, periodById.get(pid)))
      .reduce((a, i) => a + (i.nominal ?? 0), 0);

  const waiting = requests
    .filter((r) => ["diajukan", "disetujui_sebagian"].includes(r.status))
    .map((r) => ({ r, next: nextPending(approvals.filter((a) => a.request_id === r.id).sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0))) }))
    .filter((x) => x.next && (x.next.user_id === u.id || (hasRole(u, "super_admin") && !x.next.user_id)));
  const toPay = hasRole(u, "finance", "super_admin")
    ? periods.flatMap((p) => latestRequests(requests, p.id)).filter((r) => r.status === "disetujui")
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pembayaran"
        desc="Fee freelance mingguan, lembur in-house bulanan, dan transport kampanye. Semua angka dihitung dari sesi terverifikasi."
        actions={
          <>
            {hasRole(u, "manager", "finance", "super_admin", "koordinator", "hr") && <LinkBtn href="/pembayaran/laporan">Laporan</LinkBtn>}
            <LinkBtn href="/penyesuaian">Catatan manual</LinkBtn>
          </>
        }
      />

      {waiting.length > 0 && (
        <Card title={`Menunggu persetujuan saya (${waiting.length})`}>
          <Table head={["Nomor", "Brand", "Jenis", "Total", "Giliran", ""]}>
            {waiting.map(({ r, next }) => (
              <tr key={r.id}>
                <Td>{r.nomor_dokumen}{r.revisi ? ` rev.${r.revisi}` : ""}</Td>
                <Td>{ctx.L.brandName(r.brand_id)}</Td>
                <Td>{REQ_JENIS_LABEL[r.jenis] ?? r.jenis}</Td>
                <Td>{rupiah(r.total)}</Td>
                <Td>{next?.nama_snapshot} · {next?.jabatan_snapshot}</Td>
                <Td><Link prefetch={false} className="text-indigo-700 hover:underline" href={`/pembayaran/${r.period_id}#req-${r.id}`}>Buka</Link></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {toPay.length > 0 && (
        <Card title={`Siap dibayar (${toPay.length})`}>
          <Table head={["Nomor", "Brand", "Jenis", "Total", ""]}>
            {toPay.map((r) => (
              <tr key={r.id}>
                <Td>{r.nomor_dokumen}</Td>
                <Td>{ctx.L.brandName(r.brand_id)}</Td>
                <Td>{REQ_JENIS_LABEL[r.jenis] ?? r.jenis}</Td>
                <Td>{rupiah(r.total)}</Td>
                <Td><Link prefetch={false} className="text-indigo-700 hover:underline" href={`/pembayaran/${r.period_id}#req-${r.id}`}>Catat bayar</Link></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {canManagePayment(u) && (
        <Card title="Buat periode">
          <Form action={createPeriodAction} className="grid gap-3 sm:grid-cols-4 sm:items-end">
            <Field label="Jenis">
              <select name="jenis" className={input}>
                <option value="mingguan_freelance">Mingguan freelance (Senin–Minggu)</option>
                <option value="bulanan_lembur">Bulanan lembur in-house</option>
              </select>
            </Field>
            <Field label="Tanggal mulai" hint="Mingguan: otomatis ke Senin minggu itu">
              <input type="date" name="tgl_mulai" className={input} defaultValue={todayWib()} required />
            </Field>
            <Field label="Tanggal selesai" hint="Hanya untuk periode lembur">
              <input type="date" name="tgl_selesai" className={input} />
            </Field>
            <Submit>Buat periode</Submit>
          </Form>
        </Card>
      )}

      <Card title="Periode">
        <Table head={["Periode", "Jenis", "Status", "Pengajuan", "Total", ""]} empty={!sorted.length}>
          {sorted.map((p) => {
            const reqs = latestRequests(requests, p.id);
            return (
              <tr key={p.id}>
                <Td>{fmtDate(p.tgl_mulai)} – {fmtDate(p.tgl_selesai)}</Td>
                <Td>{p.jenis === "bulanan_lembur" ? "Lembur bulanan" : "Freelance mingguan"}</Td>
                <Td><StatusBadge status={p.status} /></Td>
                <Td className="space-x-1">
                  {reqs.map((r) => (
                    <Badge key={r.id} tone={r.status === "dibayar" ? "green" : r.status === "ditolak" ? "red" : "amber"}>
                      {r.nomor_dokumen.split("/").slice(-1)[0]} {r.status.replace(/_/g, " ")}
                    </Badge>
                  ))}
                </Td>
                <Td>{rupiah(totalOf(p.id))}</Td>
                <Td><Link prefetch={false} className="text-indigo-700 hover:underline" href={`/pembayaran/${p.id}`}>Detail</Link></Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
