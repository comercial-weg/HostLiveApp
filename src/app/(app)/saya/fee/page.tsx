import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { isOpOnly, isHostOrOp } from "@/lib/rbac";
import { redirect } from "next/navigation";
import { addDays, fmtDate, fmtRange, mondayOf, todayWib } from "@/lib/time";
import { TahapBadge } from "@/components/tahap-bayar";
import { tahapRequest } from "@/lib/domain/payment-tahap";
import { Alert, Badge, Card, Field, PageHeader, Stat, StatusBadge, Table, Td, input, num, rupiah } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { workerKind } from "@/lib/domain/common";
import { JENIS_JAM_LABEL, cleanKeterangan, eligibilityReasons, itemMeta, latestRequests, linesForAssignment, loadCtx } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { parseAlasan } from "@/lib/domain/adjustment";
import { confirmAction, objectAction, rekeningAction } from "./actions";
import { mask } from "@/lib/crypto";
import { fmtJam, lemburRange, loadLemburData } from "@/lib/domain/lembur";

export const dynamic = "force-dynamic";

export default async function FeeSaya() {
  const u = await requireUser();
  if (!isHostOrOp(u)) redirect("/?ditolak=1");
  // Aturan 16: halaman ini hanya memuat data milik user yang login; tidak ada data host lain.
  const opOnly = isOpOnly(u);
  const [ctx, itemsAll, periods, requests, proofs] = await Promise.all([
    loadCtx(),
    all("payment_items"),
    all("payment_periods"),
    all("payment_requests"),
    all("payment_proofs"),
  ]);
  const kind = workerKind(u.id, ctx.L);
  const freelance = kind.status_kerja === "freelance";
  const today = todayWib();
  const monday = mondayOf(today);
  const sunday = addDays(monday, 6);
  const myItems = (itemsAll as Item[]).filter((i) => i.user_id === u.id && !i.batal);
  const itemByAsg = new Map<string, Item[]>();
  for (const i of myItems) if (i.assignment_id) itemByAsg.set(i.assignment_id, [...(itemByAsg.get(i.assignment_id) ?? []), i]);

  const weekAsg = ctx.assignments
    .filter((a) => a.user_id === u.id && !["batal", "diganti"].includes(a.status))
    .map((a) => ({ a, s: ctx.session.get(a.session_id)! }))
    .filter(({ s }) => s && s.tanggal >= monday && s.tanggal <= sunday)
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));

  const weekRows = weekAsg.map(({ a, s }) => {
    const reasons = eligibilityReasons(a, ctx);
    const counted = itemByAsg.get(a.id);
    let estimasi = 0;
    let tarifText = "";
    if (counted) {
      estimasi = counted.reduce((t, i) => t + (i.nominal ?? 0), 0);
      tarifText = counted.map((i) => `${rupiah(i.tarif)}/jam`).join(" + ");
    } else if (!reasons.length || a.durasi_bayar_menit) {
      const { lines } = linesForAssignment(a, ctx);
      for (const ln of lines) if (ln.rate) estimasi += Math.round((ln.menit / 60) * (ln.rate.nilai ?? 0));
      tarifText = lines.filter((l) => l.rate).map((l) => `${rupiah(l.rate!.nilai)}/jam`).join(" + ");
    }
    return { a, s, reasons, counted: !!counted, estimasi, tarifText };
  });

  const pendingConfirm = myItems.filter((i) => i.status_konfirmasi_host === "menunggu" && !i.request_id);

  const myPeriodIds = [...new Set(myItems.map((i) => i.period_id))];
  const history = periods
    .filter((p) => myPeriodIds.includes(p.id))
    .sort((a, b) => b.tgl_mulai.localeCompare(a.tgl_mulai))
    .map((p) => {
      const its = myItems.filter((i) => i.period_id === p.id);
      const reqIds = new Set(its.map((i) => i.request_id).filter(Boolean));
      const reqs = latestRequests(requests, p.id).filter((r) => reqIds.has(r.id));
      const pr = proofs.filter((x) => reqIds.has(x.request_id));
      return {
        p,
        total: its.reduce((t, i) => t + (i.nominal ?? 0), 0),
        adj: its.filter((i) => i.adjustment_id).reduce((t, i) => t + (i.nominal ?? 0), 0),
        status: reqs.length ? (reqs.every((r) => r.status === "dibayar") ? "dibayar" : reqs[0].status) : p.status,
        tanggalBayar: pr.map((x) => x.tanggal_bayar).sort().pop() ?? "",
        proofUrl: pr[0]?.file_url ?? "",
        its,
      };
    });

  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const sumBy = (prefix: string) => myItems.filter((i) => itemMeta(i, ctx).tanggal.startsWith(prefix)).reduce((t, i) => t + (i.nominal ?? 0), 0);

  // In-house: estimasi lembur minggu ini (Spesifikasi B1–B4); pengajuannya di Talenta.
  const lembur = freelance ? undefined : lemburRange(await loadLemburData(), monday, today).find((w) => w.user_id === u.id && w.monday === monday);

  const prof = ctx.L.profile.get(u.id);
  const pendingRek = ctx.adjustments.filter((a) => a.user_id === u.id && a.jenis === "ubah_rekening" && a.status === "diajukan");

  return (
    <div className="space-y-5">
      <PageHeader
        title={freelance ? (opOnly ? "Pembayaran saya" : "Fee saya") : "Lembur saya"}
        desc={freelance ? "Rincian sesi minggu berjalan dan riwayat pembayaran. Jam dibayar mengikuti jadwal; hanya sesi dengan absen valid dan laporan terverifikasi yang dihitung." : "Jam live dan perkiraan lembur Anda dari absen. Lembur diajukan di Talenta; transport dan makan Payday/Twindate diajukan di menu Pengajuan."}
      />

      {freelance ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Estimasi minggu ini" value={rupiah(weekRows.reduce((t, r) => t + r.estimasi, 0))} sub={`${fmtDate(monday)} – ${fmtDate(sunday)}`} />
          <Stat label="Total bulan ini" value={rupiah(sumBy(month))} />
          <Stat label="Total tahun ini" value={rupiah(sumBy(year))} />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Jam live minggu ini" value={`${fmtJam((lembur?.menitReguler ?? 0) + (lembur?.menitLibur ?? 0))} jam`} sub={`dari absen · batas ${lembur?.batasJam ?? ctx.settings.batas_lembur_default} jam`} />
          <Stat label="Perkiraan lembur" value={`${fmtJam(lembur?.menitLembur ?? 0)} jam`} sub={lembur?.hariLibur.length ? `termasuk hari libur ${lembur.hariLibur.map((d) => fmtDate(d)).join(", ")}` : "di atas batas atau di hari libur nasional"} />
          <Stat label="Pengajuan lembur" value="Talenta" sub="Ajukan lembur di Talenta, bukan di Host Live" />
        </div>
      )}
      {!freelance && (lembur?.menitLembur ?? 0) > 0 && (
        <Alert tone="amber">Jam live Anda minggu ini sudah masuk hitungan lembur ({fmtJam(lembur!.menitLembur)} jam). Jangan lupa mengajukannya di Talenta.</Alert>
      )}

      {pendingConfirm.length > 0 && (
        <Card title="Mohon cek dan konfirmasi rincian fee">
          <Alert tone="blue">Rincian periode sudah dihitung. Jika ada sesi yang tidak sesuai, tekan “Ajukan keberatan” pada sesi itu di tabel minggu/periode.</Alert>
          <Form action={confirmAction} className="mt-3">
            <input type="hidden" name="item_ids" value={pendingConfirm.map((i) => i.id).join(",")} />
            <Submit>Konfirmasi {pendingConfirm.length} item ({rupiah(pendingConfirm.reduce((t, i) => t + (i.nominal ?? 0), 0))})</Submit>
          </Form>
        </Card>
      )}

      <Card title="Sesi minggu ini">
        <Table head={["Sesi", "Status absen", "Durasi bayar", ...(freelance ? ["Tarif", "Nominal"] : []), "Dihitung?", ""]} empty={!weekRows.length}>
          {weekRows.map(({ a, s, reasons, counted, estimasi, tarifText }) => (
            <tr key={a.id}>
              <Td>
                {ctx.L.brandName(s.brand_id)} · {ctx.L.platformName(s.platform_id)}
                <div className="text-xs text-slate-500">{fmtDate(s.tanggal)} {fmtRange(s.mulai_at, s.selesai_at)}</div>
              </Td>
              <Td><StatusBadge status={a.status} /></Td>
              <Td>{a.durasi_bayar_menit ? `${num(a.durasi_bayar_menit / 60, 2)} jam` : "-"}</Td>
              {freelance && <Td className="text-xs">{tarifText || "-"}</Td>}
              {freelance && <Td>{estimasi ? rupiah(estimasi) : "-"}</Td>}
              <Td>
                {counted ? <Badge tone="green">sudah dihitung</Badge> : reasons.length ? <span className="text-xs text-amber-700">Belum: {reasons.join("; ")}</span> : <Badge tone="blue">siap dihitung</Badge>}
              </Td>
              <Td><ObjectForm assignmentId={a.id} /></Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Riwayat per periode">
        <Table head={["Periode", "Rincian", "Penyesuaian", "Total", "Status", "Tanggal bayar", ""]} empty={!history.length}>
          {history.map((h) => (
            <tr key={h.p.id}>
              <Td>{fmtDate(h.p.tgl_mulai)} – {fmtDate(h.p.tgl_selesai)}</Td>
              <Td className="text-xs">
                {Object.entries(
                  h.its.reduce<Record<string, number>>((acc, i) => ((acc[i.jenis_jam] = (acc[i.jenis_jam] ?? 0) + (i.jam_atau_hari ?? 0)), acc), {}),
                ).map(([j, v]) => (
                  <div key={j}>{JENIS_JAM_LABEL[j] ?? j}: {num(v, 2)} {j === "transport" ? "hari" : j === "penyesuaian" ? "" : "jam"}</div>
                ))}
                {h.its.filter((i) => i.adjustment_id).map((i) => <div key={i.id} className="text-slate-500">{cleanKeterangan(i.keterangan)}</div>)}
              </Td>
              <Td>{h.adj ? rupiah(h.adj) : "-"}</Td>
              <Td><b>{rupiah(h.total)}</b></Td>
              <Td><TahapBadge tahap={tahapRequest(h.status)} /></Td>
              <Td>
                {h.tanggalBayar ? fmtDate(h.tanggalBayar) : "-"}
                {h.proofUrl && !opOnly && <div><a className="text-xs text-link underline" href={h.proofUrl} target="_blank">bukti transfer</a></div>}
              </Td>
              <Td>{h.status === "dibayar" ? <a className="text-xs text-link hover:underline" href={`/api/payment/slip/${h.p.id}/${u.id}`} target="_blank">Slip PDF</a> : <span className="text-xs text-slate-400">slip setelah dibayar</span>}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Rekening pembayaran">
        <div className="text-sm">
          {prof?.no_rekening ? (
            <>{prof.bank} · {mask(prof.no_rekening)} · a/n {prof.nama_rekening}</>
          ) : (
            <span className="text-slate-500">Belum ada rekening tercatat.</span>
          )}
        </div>
        {pendingRek.length > 0 ? (
          <Alert tone="amber">
            Permintaan perubahan {pendingRek.map((a) => {
              const r = parseAlasan(a.alasan).data.rekening;
              return `${a.nomor} (${r?.bank} ${mask(r?.no_rekening)})`;
            }).join(", ")} menunggu persetujuan.
          </Alert>
        ) : (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-link">Ajukan perubahan rekening</summary>
            <Form action={rekeningAction} className="mt-3 grid gap-3 sm:grid-cols-2" resetOnSuccess>
              <Field label="Bank"><input name="bank" className={input} required /></Field>
              <Field label="Nomor rekening"><input name="no_rekening" className={input} required inputMode="numeric" /></Field>
              <Field label="Nama pemilik rekening" hint="Harus atas nama sendiri"><input name="nama_rekening" className={input} required /></Field>
              <Field label="Bukti (foto buku tabungan / m-banking)"><input type="file" name="bukti" accept="image/*,application/pdf" className={input} required /></Field>
              <Field label="Alasan"><input name="alasan" className={input} /></Field>
              <div className="sm:col-span-2"><Submit>Kirim untuk persetujuan</Submit></div>
            </Form>
          </details>
        )}
      </Card>
      <p className="text-xs text-slate-500">Butuh koreksi lain? Lihat <Link prefetch={false} href="/penyesuaian" className="text-link underline">Catatan manual</Link>.</p>
    </div>
  );
}

function ObjectForm({ assignmentId }: { assignmentId: string }) {
  return (
    <details>
      <summary className="cursor-pointer text-xs text-link">Ajukan keberatan</summary>
      <Form action={objectAction} className="mt-2 w-64 space-y-2" resetOnSuccess>
        <input type="hidden" name="assignment_id" value={assignmentId} />
        <textarea name="alasan" className={input} rows={2} placeholder="Contoh: saya live sampai 15.00 tapi tercatat pulang 14.30" required />
        <Submit kind="small">Kirim</Submit>
      </Form>
    </details>
  );
}
