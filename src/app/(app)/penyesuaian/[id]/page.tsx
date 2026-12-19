import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { canSeeBrand, hasRole, ownOnly } from "@/lib/rbac";
import { fmtDate, fmtDateTime, fmtRange } from "@/lib/time";
import { Card, Field, PageHeader, StatusBadge, Table, Td, btn, input, num, rupiah } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { loadLookups } from "@/lib/domain/common";
import { JENIS_ADJ, JenisAdj, adjustmentBrand, approvalLevel, canDecide, jenisLabel, parseAlasan } from "@/lib/domain/adjustment";
import { decideAdjAction, reverseAdjAction, withdrawAdjAction } from "../actions";
import { decrypt } from "@/lib/crypto";

export const dynamic = "force-dynamic";

const AKSI: Record<string, string> = { buat: "dibuat", ubah: "diubah", setujui: "disetujui", tolak: "ditolak", tarik: "ditarik pengaju" };

export default async function AdjDetail({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser("adjustment");
  const { id } = await params;
  const a = await find("adjustments", id);
  if (!a) notFound();
  const L = await loadLookups();
  const brand = await adjustmentBrand(a, L);
  const own = ownOnly(u, "adjustment");
  if (own ? a.user_id !== u.id && a.pengaju_id !== u.id : u.brandIds !== "all" && !canSeeBrand(u, brand) && a.user_id !== u.id) redirect("/penyesuaian");

  const [logs, adjs, items, periods] = await Promise.all([all("audit_logs"), all("adjustments"), all("payment_items"), all("payment_periods")]);
  const history = logs.filter((l) => l.entitas === "adjustments" && l.entitas_id === a.id).sort((x, y) => x.waktu.localeCompare(y.waktu));
  const reversal = adjs.filter((x) => x.membatalkan_id === a.id);
  const original = a.membatalkan_id ? adjs.find((x) => x.id === a.membatalkan_id) : undefined;
  const paidItems = items.filter((i) => i.adjustment_id === a.id && !i.batal);
  const { teks, data } = parseAlasan(a.alasan);
  const decide = await canDecide(u, a);
  const level = await approvalLevel(a);
  const asg = a.assignment_id ? await find("session_assignments", a.assignment_id) : undefined;
  const sess = asg ? await find("live_sessions", asg.session_id) : undefined;
  const canReverse =
    a.status === "disetujui" && !a.membatalkan_id && JENIS_ADJ[a.jenis as JenisAdj]?.uang && hasRole(u, "super_admin", "manager", "koordinator") &&
    !reversal.some((r) => ["diajukan", "disetujui"].includes(r.status));

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${a.nomor} · ${jenisLabel(a.jenis)}`}
        desc={<span className="inline-flex items-center gap-2"><StatusBadge status={a.status} /> {L.userName(a.user_id)} · {L.brandName(brand)}</span>}
        actions={<a className={btn.secondary} href={`/api/payment/adjustment/${a.id}`} target="_blank">PDF Berita acara</a>}
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Rincian" className="lg:col-span-2">
          <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
            <dt className="text-slate-500">Orang</dt><dd className="col-span-2">{L.user.get(a.user_id)?.nama_lengkap}</dd>
            <dt className="text-slate-500">Sesi</dt><dd className="col-span-2">{sess ? `${L.brandName(sess.brand_id)} · ${L.platformName(sess.platform_id)} · ${fmtDate(sess.tanggal)} ${fmtRange(sess.mulai_at, sess.selesai_at)}` : "-"}</dd>
            {data.tanggal && <><dt className="text-slate-500">Tanggal</dt><dd className="col-span-2">{fmtDate(data.tanggal)}</dd></>}
            {a.period_id && <><dt className="text-slate-500">Periode</dt><dd className="col-span-2">{(() => { const p = periods.find((x) => x.id === a.period_id); return p ? `${fmtDate(p.tgl_mulai)}–${fmtDate(p.tgl_selesai)}` : "-"; })()}</dd></>}
            <dt className="text-slate-500">Nilai</dt>
            <dd className="col-span-2">{a.nilai_jam ? `${num(a.nilai_jam, 2)} jam ` : ""}{a.nilai_rupiah ? rupiah(a.nilai_rupiah) : ""}{!a.nilai_jam && !a.nilai_rupiah ? "tanpa efek uang" : ""}</dd>
            <dt className="text-slate-500">Alasan</dt><dd className="col-span-2 whitespace-pre-line">{teks}</dd>
            {data.perubahan && (
              <><dt className="text-slate-500">Perubahan tracker</dt><dd className="col-span-2">{Object.entries(data.perubahan).map(([k, v]) => <div key={k}>{k.replace(/_/g, " ")} → <b>{num(v, 2)}</b></div>)}{a.report_id && <Link prefetch={false} className="text-xs text-indigo-700 underline" href={`/tracker/${a.report_id}`}>buka laporan</Link>}</dd></>
            )}
            {data.rekening && (
              <><dt className="text-slate-500">Rekening baru</dt><dd className="col-span-2">{data.rekening.bank} · {decrypt(data.rekening.no_rekening)} · a/n {data.rekening.nama_rekening}</dd></>
            )}
            <dt className="text-slate-500">Bukti</dt><dd className="col-span-2">{a.bukti_url ? <a className="text-indigo-700 underline" href={a.bukti_url} target="_blank">lihat bukti</a> : "-"}</dd>
            <dt className="text-slate-500">Pengaju</dt><dd className="col-span-2">{L.userName(a.pengaju_id)} · {fmtDateTime(a.created_at)}</dd>
            <dt className="text-slate-500">Penyetuju</dt><dd className="col-span-2">{a.approver_id ? `${L.userName(a.approver_id)} · ${fmtDateTime(a.approved_at)}` : level === "manager" ? "Butuh Manager Commercial" : level === "rekening" ? "Koordinator / HR" : "Koordinator (atau Brand Approval brand terkait)"}</dd>
            {original && <><dt className="text-slate-500">Membatalkan</dt><dd className="col-span-2"><Link prefetch={false} className="text-indigo-700 underline" href={`/penyesuaian/${original.id}`}>{original.nomor}</Link></dd></>}
            {reversal.length > 0 && <><dt className="text-slate-500">Catatan balik</dt><dd className="col-span-2">{reversal.map((r) => <Link prefetch={false} key={r.id} className="mr-2 text-indigo-700 underline" href={`/penyesuaian/${r.id}`}>{r.nomor} ({r.status})</Link>)}</dd></>}
            {paidItems.length > 0 && <><dt className="text-slate-500">Masuk pembayaran</dt><dd className="col-span-2">{paidItems.map((i) => <Link prefetch={false} key={i.id} className="mr-2 text-indigo-700 underline" href={`/pembayaran/${i.period_id}`}>{rupiah(i.nominal)}</Link>)}</dd></>}
          </dl>
        </Card>
        <div className="space-y-5">
          {decide.ok && (
            <Card title="Keputusan">
              <Form action={decideAdjAction} className="space-y-2">
                <input type="hidden" name="id" value={a.id} />
                <Field label="Catatan (wajib jika menolak)"><textarea name="catatan" rows={2} className={input} /></Field>
                <div className="flex gap-2">
                  <Submit name="keputusan" value="disetujui">Setujui</Submit>
                  <Submit name="keputusan" value="ditolak" kind="danger">Tolak</Submit>
                </div>
              </Form>
            </Card>
          )}
          {!decide.ok && a.status === "diajukan" && <p className="text-xs text-slate-500">{decide.reason}</p>}
          {a.status === "diajukan" && (a.pengaju_id === u.id || hasRole(u, "super_admin")) && (
            <ActionButton action={withdrawAdjAction} fields={{ id: a.id }} confirm="Tarik catatan ini?">Tarik catatan</ActionButton>
          )}
          {canReverse && (
            <Card title="Batalkan dengan catatan balik">
              <Form action={reverseAdjAction} className="space-y-2">
                <input type="hidden" name="id" value={a.id} />
                <Field label="Alasan pembatalan"><input name="alasan" className={input} required /></Field>
                <Submit kind="secondary">Buat catatan balik</Submit>
              </Form>
            </Card>
          )}
          <Card title="Riwayat">
            <Table head={["Waktu", "Oleh", "Aksi"]} empty={!history.length}>
              {history.map((h) => (
                <tr key={h.id}>
                  <Td className="text-xs">{fmtDateTime(h.waktu)}</Td>
                  <Td className="text-xs">{L.userName(h.aktor_id)}</Td>
                  <Td className="text-xs">{AKSI[h.aksi] ?? h.aksi}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      </div>
    </div>
  );
}
