import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole } from "@/lib/rbac";
import { bulanPanjang, fmtDate, todayWib } from "@/lib/time";
import { Card, PageHeader, StatusBadge, Table, Td, btn, input, num, pct, rupiah } from "@/components/ui";
import { REQ_JENIS_LABEL, itemMeta, latestRequests, loadCtx, requestJenisOf } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { sessionMinutes } from "@/lib/domain/common";

export const dynamic = "force-dynamic";

export default async function LaporanPembayaran({ searchParams }: { searchParams: Promise<{ bulan?: string }> }) {
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "manager", "finance", "koordinator", "hr")) redirect("/?ditolak=1");
  const bulan = (await searchParams).bulan || todayWib().slice(0, 7);
  const [y, m] = bulan.split("-").map(Number);
  const showBiaya = hasRole(u, "super_admin", "manager", "finance");
  const showBayar = hasRole(u, "super_admin", "finance", "manager");
  const [items, requests, periods, proofs, ctx] = await Promise.all([
    all("payment_items"),
    all("payment_requests"),
    all("payment_periods"),
    all("payment_proofs"),
    loadCtx(),
  ]);
  const periodById = new Map(periods.map((p) => [p.id, p]));

  // Rekap biaya per brand
  type Agg = { menit: number; gmv: number; fee: number; lembur: number; transport: number };
  const agg = new Map<string, Agg>();
  const get = (b: string) => agg.get(b) ?? (agg.set(b, { menit: 0, gmv: 0, fee: 0, lembur: 0, transport: 0 }), agg.get(b)!);
  for (const i of items as Item[]) {
    if (i.batal) continue;
    const meta = itemMeta(i, ctx, periodById.get(i.period_id));
    if (!meta.tanggal.startsWith(bulan)) continue;
    const a = get(meta.brand_id);
    const j = requestJenisOf(i, ctx);
    if (j === "transport") a.transport += i.nominal ?? 0;
    else if (j === "lembur") a.lembur += i.nominal ?? 0;
    else a.fee += i.nominal ?? 0;
  }
  for (const s of ctx.sessions) {
    if (!s.tanggal.startsWith(bulan)) continue;
    const r = ctx.reportBySession.get(s.id);
    if (r?.status !== "diverifikasi") continue;
    const a = get(s.brand_id);
    a.menit += sessionMinutes(s);
    a.gmv += r.gmv ?? 0;
  }
  const biayaRows = [...agg.entries()].map(([b, a]) => ({ brand: ctx.L.brandName(b), ...a, total: a.fee + a.lembur + a.transport })).sort((a, b) => a.brand.localeCompare(b.brand));

  // Rekap pembayaran (pengajuan terbaru per periode)
  const reqs = periods
    .flatMap((p) => latestRequests(requests, p.id).map((r) => ({ r, p })))
    .filter(({ p }) => p.tgl_mulai.startsWith(bulan) || p.tgl_selesai.startsWith(bulan))
    .sort((a, b) => a.r.nomor_dokumen.localeCompare(b.r.nomor_dokumen));
  const paidTotal = reqs.filter((x) => x.r.status === "dibayar").reduce((a, x) => a + (x.r.total ?? 0), 0);
  const unpaidTotal = reqs.filter((x) => x.r.status !== "dibayar").reduce((a, x) => a + (x.r.total ?? 0), 0);
  const lemburPeriods = periods.filter((p) => p.jenis === "bulanan_lembur" && (p.tgl_mulai.startsWith(bulan) || p.tgl_selesai.startsWith(bulan)));

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Laporan pembayaran · ${bulanPanjang(m)} ${y}`}
        actions={
          <form className="flex gap-2">
            <input type="month" name="bulan" defaultValue={bulan} className={input} />
            <button className={btn.secondary}>Tampilkan</button>
          </form>
        }
      />
      {showBiaya && (
        <Card title="Rekap biaya live per brand">
          <Table head={["Brand", "Jam live", "Fee freelance", "Lembur", "Transport", "Total biaya", "GMV terverifikasi", "Biaya / GMV"]} empty={!biayaRows.length}>
            {biayaRows.map((r) => (
              <tr key={r.brand}>
                <Td>{r.brand}</Td>
                <Td>{num(r.menit / 60, 1)}</Td>
                <Td>{rupiah(r.fee)}</Td>
                <Td>{rupiah(r.lembur)}</Td>
                <Td>{rupiah(r.transport)}</Td>
                <Td><b>{rupiah(r.total)}</b></Td>
                <Td>{rupiah(r.gmv)}</Td>
                <Td>{r.gmv ? pct(r.total / r.gmv, 2) : "-"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {showBayar && (
        <Card title={`Rekap pengajuan · sudah dibayar ${rupiah(paidTotal)} · belum ${rupiah(unpaidTotal)}`}>
          <Table head={["Nomor", "Periode", "Brand", "Jenis", "Total", "Status", "Tanggal bayar"]} empty={!reqs.length}>
            {reqs.map(({ r, p }) => (
              <tr key={r.id}>
                <Td><Link prefetch={false} href={`/pembayaran/${p.id}#req-${r.id}`} className="text-indigo-700 hover:underline">{r.nomor_dokumen}{r.revisi ? ` rev.${r.revisi}` : ""}</Link></Td>
                <Td>{fmtDate(p.tgl_mulai)}–{fmtDate(p.tgl_selesai)}</Td>
                <Td>{ctx.L.brandName(r.brand_id)}</Td>
                <Td>{REQ_JENIS_LABEL[r.jenis] ?? r.jenis}</Td>
                <Td>{rupiah(r.total)}</Td>
                <Td><StatusBadge status={r.status} /></Td>
                <Td>{proofs.filter((x) => x.request_id === r.id).map((x) => fmtDate(x.tanggal_bayar)).join(", ") || "-"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      <Card title="Rekap lembur in-house untuk HR">
        {lemburPeriods.length ? (
          <ul className="space-y-1 text-sm">
            {lemburPeriods.map((p) => (
              <li key={p.id}>
                <a className="text-indigo-700 hover:underline" href={`/api/payment/lembur/${p.id}`} target="_blank">PDF rekap lembur {fmtDate(p.tgl_mulai)}–{fmtDate(p.tgl_selesai)}</a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">Belum ada periode lembur di bulan ini.</p>
        )}
      </Card>
    </div>
  );
}
