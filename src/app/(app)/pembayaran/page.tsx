import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole, isOpOnly } from "@/lib/rbac";
import { addDays, fmtDate, mondayOf, todayWib } from "@/lib/time";
import { fmtJam, lemburRange, loadLemburData } from "@/lib/domain/lembur";
import { Badge, Card, Field, LinkBtn, PageHeader, StatusBadge, Table, Td, input, rupiah } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { createPeriodAction } from "./actions";
import { TahapBadge } from "@/components/tahap-bayar";
import { TAHAP_LABEL, TAHAP_TONE, tahapPeriode, tahapRequest } from "@/lib/domain/payment-tahap";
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
  // Spesifikasi B4: host karyawan yang perlu mengisi lembur di Talenta (4 minggu terakhir).
  const canSeeTalenta = hasRole(u, "super_admin", "manager", "koordinator", "hr", "finance");
  const talenta = canSeeTalenta
    ? lemburRange(await loadLemburData(), addDays(mondayOf(todayWib()), -21), todayWib())
        .filter((w) => w.menitLembur > 0 && (u.brandIds === "all" || u.brandIds.includes(w.brandUtama) || [...w.perBrand.keys()].some((b) => u.brandIds.includes(b))))
        .sort((a, b) => b.monday.localeCompare(a.monday) || b.menitLembur - a.menitLembur)
    : [];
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
        desc="Fee freelance mingguan serta transport dan penyesuaian karyawan bulanan. Lembur karyawan diajukan di Talenta; di sini hanya pengingatnya. Semua angka dihitung dari sesi terverifikasi."
        actions={
          <>
            {hasRole(u, "manager", "finance", "super_admin", "koordinator", "hr") && <LinkBtn href="/pembayaran/laporan">Laporan</LinkBtn>}
            <LinkBtn href="/penyesuaian">Catatan manual</LinkBtn>
          </>
        }
      />

      {talenta.length > 0 && (
        <Card id="talenta" title={`Perlu mengisi lembur di Talenta (${talenta.length})`}>
          <p className="mb-2 text-xs text-slate-500">Estimasi dari absen host karyawan. Batas per minggu mengikuti brand utama; jam di hari libur nasional dihitung lembur penuh. Pengajuan dan pembayarannya lewat Talenta.</p>
          <Table head={["Host", "Minggu", "Jam live", "Batas", "Lembur", "Estimasi biaya"]}>
            {talenta.map((w) => (
              <tr key={w.user_id + w.monday}>
                <Td><Link prefetch={false} className="text-link hover:underline" href={`/orang/${w.user_id}`}>{ctx.L.userName(w.user_id)}</Link></Td>
                <Td>{fmtDate(w.monday)} – {fmtDate(addDays(w.monday, 6))}</Td>
                <Td>{fmtJam(w.menitReguler + w.menitLibur)} jam</Td>
                <Td>{w.batasJam} jam{w.brandUtama && ctx.L.brandName(w.brandUtama) ? ` (${ctx.L.brandName(w.brandUtama)})` : ""}</Td>
                <Td>{fmtJam(w.menitLembur)} jam{w.hariLibur.length ? ` (libur ${w.hariLibur.map((d) => fmtDate(d)).join(", ")})` : ""}</Td>
                <Td>{rupiah(w.rupiah)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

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
                <Td><Link prefetch={false} className="text-link hover:underline" href={`/pembayaran/${r.period_id}#req-${r.id}`}>Buka</Link></Td>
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
                <Td><Link prefetch={false} className="text-link hover:underline" href={`/pembayaran/${r.period_id}#req-${r.id}`}>Catat bayar</Link></Td>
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
                <option value="bulanan_lembur">Bulanan karyawan (transport & penyesuaian)</option>
              </select>
            </Field>
            <Field label="Tanggal mulai" hint="Mingguan: otomatis ke Senin minggu itu">
              <input type="date" name="tgl_mulai" className={input} defaultValue={todayWib()} required />
            </Field>
            <Field label="Tanggal selesai" hint="Hanya untuk periode bulanan karyawan">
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
                <Td>{p.jenis === "bulanan_lembur" ? "Karyawan bulanan" : "Freelance mingguan"}</Td>
                <Td><TahapBadge tahap={tahapPeriode(p, reqs)} /></Td>
                <Td className="space-x-1">
                  {reqs.map((r) => (
                    <Badge key={r.id} tone={TAHAP_TONE[tahapRequest(r.status)]}>
                      {r.nomor_dokumen.split("/").slice(-1)[0]} {TAHAP_LABEL[tahapRequest(r.status)].toLowerCase()}
                    </Badge>
                  ))}
                </Td>
                <Td>{rupiah(totalOf(p.id))}</Td>
                <Td><Link prefetch={false} className="text-link hover:underline" href={`/pembayaran/${p.id}`}>Detail</Link></Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
