import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { hasRole, isOpOnly } from "@/lib/rbac";
import { fmtDate, fmtDateTime, fmtRange, todayWib } from "@/lib/time";
import { Alert, Badge, Card, Field, PageHeader, Stat, StatusBadge, Table, Td, btn, input, rupiah, num } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import {
  JENIS_JAM_LABEL, PAYMENT_ROLES, RECOMPUTE_OK, REQ_JENIS_LABEL, canActOn, canFinance, canManagePayment, formRows,
  latestRequests, loadCtx, nextPending, periodAssignments, sumNominal, selfApproval, hrOnly, tahapPeriode, tahapRequest, canUploadWetSignature, jalurOf, paymentScope, isBrandApprovalOnly, isSignatoryOnly } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { advanceAction, computeAction, decideAction, paidAction, returnAction, submitAction, wetApprovalAction } from "../actions";
import { TahapBadge, TahapStepper } from "@/components/tahap-bayar";

export const dynamic = "force-dynamic";

export default async function PeriodDetail({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser();
  if (isOpOnly(u) || !hasRole(u, ...PAYMENT_ROLES)) redirect("/?ditolak=1");
  const { id } = await params;
  const p = await find("payment_periods", id);
  if (!p) notFound();
  const [itemsAll, requests, approvals, proofs, ctx] = await Promise.all([
    all("payment_items"),
    all("payment_requests"),
    all("payment_approvals"),
    all("payment_proofs"),
    loadCtx(),
  ]);
  const scope = paymentScope(u, ctx, approvals);
  if (!scope.periodOk(p, requests)) notFound();
  // Dokumen pengajuan utuh (memuat fee OP) hanya untuk peran lintas brand atau penandatangan rantainya.
  const docLimited = isBrandApprovalOnly(u) || isSignatoryOnly(u);
  const visible = (brandId: string) => scope.brandOk(brandId) && (!isBrandApprovalOnly(u) || p.jenis === "mingguan_freelance");
  const items = (itemsAll as Item[]).filter((i) => i.period_id === p.id && !i.batal && scope.itemOk(i, p));
  const manage = canManagePayment(u);
  const finance = canFinance(u);
  const wetUploader = canUploadWetSignature(u);
  const asg = periodAssignments(p, ctx).filter((x) => visible(ctx.session.get(x.a.session_id)?.brand_id ?? "") && (!isBrandApprovalOnly(u) || x.a.peran === "host"));
  const notEligible = asg.filter((x) => x.reasons.length);
  const paidAssignments = new Set(items.map((i) => i.assignment_id).filter(Boolean));
  const allReqs = requests.filter((r) => r.period_id === p.id && scope.requestOk(r, p)).sort((a, b) => a.nomor_dokumen.localeCompare(b.nomor_dokumen) || (b.revisi ?? 0) - (a.revisi ?? 0));
  const latest = new Set(latestRequests(requests, p.id).map((r) => r.id));
  const rows = formRows(items, ctx, p);
  const byPerson = new Map<string, typeof rows>();
  for (const r of rows) byPerson.set(r.user_id, [...(byPerson.get(r.user_id) ?? []), r]);
  const konf = (uid: string) => {
    const its = items.filter((i) => i.user_id === uid && i.status_konfirmasi_host);
    if (!its.length) return null;
    if (its.some((i) => i.status_konfirmasi_host === "keberatan")) return <Badge tone="red">keberatan</Badge>;
    if (its.every((i) => i.status_konfirmasi_host === "dikonfirmasi")) return <Badge tone="green">dikonfirmasi</Badge>;
    return <Badge tone="amber">menunggu konfirmasi</Badge>;
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${p.jenis === "bulanan_lembur" ? "Karyawan: transport & penyesuaian" : "Fee freelance"} · ${fmtDate(p.tgl_mulai)} – ${fmtDate(p.tgl_selesai)}`}
        desc={<span className="inline-flex items-center gap-2 text-xs">Status rinci <StatusBadge status={p.status} /> · cutoff {fmtDateTime(p.cutoff_at)}</span>}
        actions={
          <>
            {p.jenis === "bulanan_lembur" && items.some((i) => i.jenis_jam.startsWith("lembur")) && <a className={btn.secondary} href={`/api/payment/lembur/${p.id}`} target="_blank">PDF Rekap lembur HR (periode lama)</a>}
            {items.some((i) => i.jenis_jam === "transport") && !docLimited && <a className={btn.secondary} href={`/api/payment/transport/${p.id}`} target="_blank">PDF Form transport</a>}
          </>
        }
      />
      <TahapStepper tahap={tahapPeriode(p, latestRequests(requests, p.id))} />

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Total periode" value={rupiah(sumNominal(items))} />
        <Stat label="Orang" value={byPerson.size} />
        <Stat label="Sesi sudah dihitung" value={paidAssignments.size} sub={`dari ${asg.length} sesi di periode`} />
        <Stat label="Sesi belum memenuhi syarat" value={notEligible.length} />
      </div>

      {manage && (
        <Card title="Langkah">
          <div className="flex flex-wrap gap-2">
            {RECOMPUTE_OK.has(p.status) && (
              <Form action={computeAction}>
                <input type="hidden" name="period_id" value={p.id} />
                <Submit>{p.status === "terbuka" ? "Hitung pembayaran" : "Hitung ulang"}</Submit>
              </Form>
            )}
            {p.status === "dihitung" && p.jenis === "mingguan_freelance" && (
              <ActionButton action={advanceAction} fields={{ period_id: p.id, to: "menunggu_konfirmasi" }} kind="secondary">Kirim ke host untuk konfirmasi</ActionButton>
            )}
            {["dihitung", "menunggu_konfirmasi"].includes(p.status) && (
              <ActionButton action={advanceAction} fields={{ period_id: p.id, to: "direview" }} kind="secondary">Tandai direview</ActionButton>
            )}
            {["dihitung", "menunggu_konfirmasi", "direview"].includes(p.status) && items.length > 0 && (
              <ActionButton action={submitAction} fields={{ period_id: p.id }} kind="primary" confirm="Ajukan pembayaran? Setelah diajukan item tidak bisa diubah.">Ajukan ke penandatangan</ActionButton>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">Alur: Terbuka → Dihitung → Menunggu konfirmasi → Direview → Diajukan → Disetujui → Dibayar → Ditutup. Pengajuan yang ditolak kembali ke Direview dan diajukan ulang dengan nomor revisi.</p>
        </Card>
      )}
      {finance && p.status === "dibayar" && (
        <ActionButton action={advanceAction} fields={{ period_id: p.id, to: "ditutup" }} kind="secondary">Tutup periode</ActionButton>
      )}

      {allReqs.length > 0 && (
        <Card title="Pengajuan">
          <div className="space-y-4">
            {allReqs.map((r) => {
              const aps = approvals.filter((a) => a.request_id === r.id).sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0));
              const next = nextPending(aps);
              const myTurn = latest.has(r.id) && next && ["diajukan", "disetujui_sebagian"].includes(r.status) && canActOn(u, next);
              const pr = proofs.filter((x) => x.request_id === r.id);
              const pendingAps = aps.filter((a) => !a.keputusan);
              const approvalOpen = latest.has(r.id) && ["diajukan", "disetujui_sebagian"].includes(r.status) && pendingAps.length > 0;
              const signed = aps.filter((a) => a.peran_ttd !== "diajukan" && a.keputusan === "setuju");
              const wetCount = signed.filter((a) => jalurOf(a.jalur) === "basah").length;
              const fullyApproved = ["disetujui", "dibayar"].includes(r.status);
              return (
                <div key={r.id} id={`req-${r.id}`} className={`rounded-lg border p-3 ${latest.has(r.id) ? "border-slate-200" : "border-dashed border-slate-200 opacity-70"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium">{r.nomor_dokumen}{r.revisi ? ` · revisi ${r.revisi}` : ""} <TahapBadge tahap={tahapRequest(r.status)} /></div>
                      <div className="text-xs text-slate-500">{ctx.L.brandName(r.brand_id)} · {REQ_JENIS_LABEL[r.jenis] ?? r.jenis} · {rupiah(r.total)} · diajukan {ctx.L.userName(r.diajukan_oleh)} {fmtDateTime(r.diajukan_at)}</div>
                      {r.catatan_tolak && <div className="mt-1 text-xs text-rose-700">Dikembalikan: {r.catatan_tolak.replace(/^Dikembalikan Finance: /, "Finance — ")}</div>}
                      {fullyApproved && (
                        <div className="mt-1 text-xs">
                          {jalurOf(r.jalur_approval) === "basah" ? (
                            <Badge tone="violet">{wetCount < signed.length ? "Disetujui lewat sistem + tanda tangan basah" : "Disetujui lewat tanda tangan basah"}</Badge>
                          ) : (
                            <Badge tone="green">Disetujui lewat sistem</Badge>
                          )}
                          {r.berkas_ttd && <> <a className="text-link underline" href={r.berkas_ttd} target="_blank">lihat berkas</a></>}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(!docLimited || scope.signer.has(r.id)) && (
                        <>
                          <a className={btn.small} href={`/api/payment/form/${r.id}`} target="_blank">PDF Form</a>
                          {r.jenis === "fee_freelance" && <a className={btn.small} href={`/api/payment/memo/${r.id}`} target="_blank">PDF Memo</a>}
                          <a className={btn.small} href={`/api/payment/excel/${r.id}`}>Excel</a>
                        </>
                      )}
                    </div>
                  </div>
                  <ol className="mt-2 grid gap-1 text-xs sm:grid-cols-3">
                    {aps.map((a) => (
                      <li key={a.id} className={`rounded border px-2 py-1 ${a.id === next?.id ? "border-amber-300 bg-amber-50" : "border-slate-100"}`}>
                        <span className="text-slate-500">{a.peran_ttd || "disetujui"}:</span> {a.nama_snapshot || "-"} <span className="text-slate-400">({a.jabatan_snapshot})</span>
                        <div>
                          {a.keputusan ? (
                            <>
                              <StatusBadge status={a.keputusan === "setuju" ? "disetujui" : "ditolak"} />{" "}
                              {jalurOf(a.jalur) === "basah" ? fmtDate(a.waktu) : fmtDateTime(a.waktu)}
                            </>
                          ) : a.id === next?.id ? "menunggu" : "—"}
                        </div>
                        {a.keputusan === "setuju" && a.peran_ttd !== "diajukan" && (
                          <div className="text-[11px]">
                            {jalurOf(a.jalur) === "basah" ? (
                              <>Disetujui lewat tanda tangan basah{r.berkas_ttd ? <> (<a className="text-link underline" href={r.berkas_ttd} target="_blank">lihat berkas</a>)</> : null}</>
                            ) : (
                              <span className="text-slate-500">Disetujui lewat sistem</span>
                            )}
                          </div>
                        )}
                        {a.catatan && <div className="text-slate-500">{a.catatan}</div>}
                      </li>
                    ))}
                  </ol>
                  {myTurn && (selfApproval(u, r, next) || hrOnly(u)) && (
                    <Alert tone="amber">{hrOnly(u) ? "HR tidak menyetujui pembayaran." : "Ini pengajuan Anda sendiri; pengaju tidak bisa menyetujuinya. Minta penyetuju lain."}</Alert>
                  )}
                  {myTurn && !selfApproval(u, r, next) && !hrOnly(u) && (
                    <Form action={decideAction} className="mt-3 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="request_id" value={r.id} />
                      <div className="min-w-[220px] flex-1"><Field label="Catatan (wajib jika menolak)"><input name="catatan" className={input} /></Field></div>
                      <Submit name="keputusan" value="setuju">Setujui</Submit>
                      <Submit name="keputusan" value="tolak" kind="danger">Tolak</Submit>
                    </Form>
                  )}
                  {approvalOpen && wetUploader && (
                    <div className="mt-3 rounded-md border border-soft-strong bg-soft p-3">
                      <div className="text-sm font-medium">Approval tanda tangan basah</div>
                      <p className="mt-1 text-xs text-slate-600">
                        Alternatif selain persetujuan lewat sistem: 1. Unduh <a className="text-link underline" href={`/api/payment/form/${r.id}`} target="_blank">PDF Form</a>.
                        2. Minta tanda tangan basah dari penandatangan yang masih menunggu. 3. Unggah hasil scan/foto form yang sudah ditandatangani.
                        Setelah diunggah, semua penandatangan yang masih menunggu ({pendingAps.map((a) => a.nama_snapshot || "-").join(", ")}) tercatat setuju lewat tanda tangan basah; persetujuan lewat sistem yang sudah ada tetap tercatat.
                      </p>
                      <Form action={wetApprovalAction} className="mt-2 space-y-2" confirm="Catat semua penandatangan yang menunggu sebagai sudah menandatangani form basah?">
                        <input type="hidden" name="request_id" value={r.id} />
                        <div className="grid gap-2 sm:grid-cols-3">
                          {pendingAps.map((a) => (
                            <Field key={a.id} label={`Tgl tanda tangan ${a.nama_snapshot || "-"}`}>
                              <input type="date" name={`tgl_${a.id}`} defaultValue={todayWib()} max={todayWib()} className={input} />
                            </Field>
                          ))}
                        </div>
                        <div className="grid gap-2 sm:grid-cols-3 sm:items-end">
                          <Field label="Atau satu tanggal untuk semua (opsional)"><input type="date" name="tanggal_semua" max={todayWib()} className={input} /></Field>
                          <Field label="Scan/foto form bertanda tangan"><input type="file" name="berkas" accept="image/*,application/pdf" className={input} required /></Field>
                          <Submit>Unggah & catat disetujui</Submit>
                        </div>
                      </Form>
                    </div>
                  )}
                  {finance && latest.has(r.id) && ["diajukan", "disetujui_sebagian", "disetujui"].includes(r.status) && (
                    <Form action={returnAction} className="mt-3 flex flex-wrap items-end gap-2" confirm="Kembalikan pengajuan ini ke koordinator? Angkanya bisa dihitung ulang setelah dikembalikan.">
                      <input type="hidden" name="request_id" value={r.id} />
                      <div className="min-w-[220px] flex-1"><Field label="Catatan perbaikan untuk koordinator"><input name="catatan" required className={input} /></Field></div>
                      <Submit kind="secondary">Kembalikan ke koordinator</Submit>
                    </Form>
                  )}
                  {finance && r.status === "disetujui" && latest.has(r.id) && (
                    <Form action={paidAction} className="mt-3 grid gap-2 sm:grid-cols-3 sm:items-end">
                      <input type="hidden" name="request_id" value={r.id} />
                      <Field label="Tanggal bayar"><input type="date" name="tanggal_bayar" defaultValue={todayWib()} className={input} required /></Field>
                      <Field label="Bukti transfer"><input type="file" name="bukti" accept="image/*,application/pdf" className={input} required /></Field>
                      <Submit>Catat sudah dibayar</Submit>
                    </Form>
                  )}
                  {pr.map((x) => (
                    <div key={x.id} className="mt-2 text-xs">Dibayar {fmtDate(x.tanggal_bayar)} · <a className="text-link underline" href={x.file_url} target="_blank">bukti transfer</a></div>
                  ))}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Card title="Rincian per orang">
        {!rows.length ? (
          <p className="text-sm text-slate-500">Belum ada item. {manage && RECOMPUTE_OK.has(p.status) ? "Tekan “Hitung pembayaran”." : ""}</p>
        ) : (
          <Table head={["Nama", "Brand", "Peran", "Jenis jam", "Durasi", "Tarif", "Nominal", "Catatan", "Konfirmasi", ""]}>
            {[...byPerson.entries()].flatMap(([uid, list]) => [
              ...list.map((r, i) => (
                <tr key={`${uid}-${i}`}>
                  <Td>{i === 0 ? <b>{r.nama}</b> : ""}</Td>
                  <Td>{r.brand}</Td>
                  <Td>{r.peran}</Td>
                  <Td>{JENIS_JAM_LABEL[r.jenis_jam] ?? r.jenis_jam}</Td>
                  <Td className="whitespace-nowrap">{r.jenis_jam === "transport" ? `${num(r.jam)} hari` : `${num(r.jam, 2)} jam`}</Td>
                  <Td>{r.tarif ? rupiah(r.tarif) : "-"}</Td>
                  <Td>{rupiah(r.nominal)}</Td>
                  <Td className="text-xs text-slate-500">{r.notes}</Td>
                  <Td>{i === 0 ? konf(uid) : null}</Td>
                  <Td>{i === 0 && <a className="text-xs text-link hover:underline" href={`/api/payment/slip/${p.id}/${uid}`} target="_blank">Slip</a>}</Td>
                </tr>
              )),
              list.length > 1 && <tr key={`${uid}-total`} className="bg-slate-50">
                <Td className="text-xs text-slate-500" >Subtotal</Td><Td /><Td /><Td /><Td /><Td />
                <Td><b>{rupiah(list.reduce((a, r) => a + r.nominal, 0))}</b></Td><Td /><Td /><Td />
              </tr>,
            ])}
          </Table>
        )}
      </Card>

      {notEligible.length > 0 && (
        <Card title={`Sesi belum dihitung (${notEligible.length})`}>
          <Alert tone="amber">Sesi berikut belum memenuhi syarat bayar. Lengkapi absensi, verifikasi, atau laporan, lalu hitung ulang. Kasus khusus lewat Catatan manual.</Alert>
          <div className="mt-3">
            <Table head={["Nama", "Sesi", "Alasan"]}>
              {notEligible.map(({ a, reasons }) => {
                const s = ctx.session.get(a.session_id)!;
                return (
                  <tr key={a.id}>
                    <Td>{ctx.L.userName(a.user_id)}</Td>
                    <Td>{ctx.L.brandName(s.brand_id)} · {ctx.L.platformName(s.platform_id)} · {fmtDate(s.tanggal)} {fmtRange(s.mulai_at, s.selesai_at)}</Td>
                    <Td className="text-xs">{reasons.join("; ")}</Td>
                  </tr>
                );
              })}
            </Table>
          </div>
        </Card>
      )}
    </div>
  );
}
