import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, find, isQuotaError } from "@/lib/db";
import { perluKeputusan, slotKelas } from "@/lib/domain/slot";
import { Ikon, IconLabel, LiveBadge, Orang, PlatformChip, SlotChip } from "@/components/icons";
import { can, canSeeBrand, hasRole, ownOnly } from "@/lib/rbac";
import { loadLookups, sessionLabel } from "@/lib/domain/common";
import { KEPUTUSAN_SLOT, isActiveAssignment, suggestCandidates } from "@/lib/domain/schedule";
import { fmtDateTime, wibParts } from "@/lib/time";
import { Alert, Badge, Card, Field, PageHeader, StatusBadge, Table, Td, btn, input, num } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import {
  approveEmptyAction, assignAction, cancelSessionAction, decisionAction, editTimeAction, exceptAction, offerAction, porsiAction, replaceAction, unassignAction,
} from "../../actions";

export const dynamic = "force-dynamic";

export default async function SesiJadwalPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser("jadwal");
  if (ownOnly(u, "jadwal")) redirect("/saya/jadwal");
  const { id } = await params;
  const s = await find("live_sessions", id);
  if (!s || !canSeeBrand(u, s.brand_id)) notFound();
  const [L, week, assignments, violations, logs, reports, payItems, payRequests] = await Promise.all([
    loadLookups(), find("schedule_weeks", s.week_id), all("session_assignments"), all("rule_violations"), all("attendance_logs"),
    all("live_reports"), all("payment_items"), all("payment_requests"),
  ]);
  // Tautan laporan sesi (poin 7) dan status approval fee (poin 5) untuk interaksi sel tabel (poin 10.4).
  const report = reports.find((r) => r.session_id === s.id);
  const reqById = new Map(payRequests.map((r) => [r.id, r]));
  const feeOf = (assignmentId: string) => {
    const it = payItems.find((i) => i.assignment_id === assignmentId && !i.batal);
    const rq = it ? reqById.get(it.request_id) : undefined;
    return rq ? { status: rq.status, nomor: rq.nomor_dokumen, id: rq.id, jalur: rq.jalur_approval === "basah" ? "tanda tangan basah" : "sistem" } : null;
  };
  const canTracker = can(u, "tracker");
  const canPay = can(u, "pembayaran_approval");
  const asg = assignments.filter((a) => a.session_id === s.id);
  const active = asg.filter(isActiveAssignment);
  const multiHost = (s.butuh_host ?? 1) > 1 || active.filter((a) => a.peran === "host").length > 1;
  const canManage = can(u, "jadwal", "K") && week?.status !== "menunggu_approval" && !["selesai", "batal"].includes(s.status);
  const canApprove = hasRole(u, "super_admin") || (hasRole(u, "brand_approval") && canSeeBrand(u, s.brand_id));
  const needHost = active.filter((a) => a.peran === "host").length < (s.butuh_host ?? 1);
  const needOp = active.filter((a) => a.peran === "op").length < (s.butuh_op ?? 0);
  const kelas = slotKelas(s, active.filter((a) => a.peran === "host").length, active.filter((a) => a.peran === "op").length);
  // Usulan kandidat dihitung terpisah: kalau gagal (mis. kuota Sheets), halaman tetap tampil.
  let candError = "";
  const [hostCands, opCands] = canManage
    ? await Promise.all([suggestCandidates(s.id, "host"), (s.butuh_op ?? 0) > 0 ? suggestCandidates(s.id, "op") : Promise.resolve([])]).catch((e) => {
        console.error("[jadwal/sesi] usulan kandidat gagal:", e);
        candError = isQuotaError(e)
          ? "Usulan kandidat belum bisa dimuat karena Google Sheets sedang sibuk. Muat ulang halaman sebentar lagi."
          : "Usulan kandidat belum bisa dimuat. Muat ulang halaman; jika berulang, hubungi admin.";
        return [[], []] as Awaited<ReturnType<typeof suggestCandidates>>[];
      })
    : [[], []];

  return (
    <div>
      <PageHeader
        title="Detail slot"
        desc={sessionLabel(s, L)}
        actions={<Link prefetch={false} className={btn.secondary} href={`/jadwal?brand=${s.brand_id}&minggu=${week?.tgl_mulai_minggu ?? ""}`}>← Kembali ke minggu</Link>}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Info slot">
          <dl className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-1">Status: <StatusBadge status={s.status} /> <SlotChip kelas={kelas} />{s.status === "berjalan" && <LiveBadge />}</div>
            <div className="flex items-center gap-1">Platform: <PlatformChip nama={L.platformName(s.platform_id)} /></div>
            <div><IconLabel icon={Ikon.studio}>Studio: {L.studioName(s.studio_id)}</IconLabel></div>
            <div>Kebutuhan: {s.butuh_host ?? 1} host{(s.butuh_op ?? 0) > 0 ? `, ${s.butuh_op} OP` : ""}</div>
            {wibParts(s.selesai_at).date !== wibParts(s.mulai_at).date && <div><Badge tone="violet">Selesai dini hari berikutnya</Badge></div>}
            <div>Jadwal minggu: <StatusBadge status={week?.status ?? "-"} /></div>
            {s.campaign_id && <div><Badge tone="violet">Hari kampanye</Badge></div>}
            <div className="flex flex-wrap items-center gap-1">
              <IconLabel icon={Ikon.dokumen}>Laporan sesi:</IconLabel>
              {report ? <StatusBadge status={report.status} /> : <span className="text-slate-500">belum diisi</span>}
              {report && canTracker && <Link prefetch={false} className="text-xs text-link underline" href={`/tracker/${s.id}`}>buka laporan</Link>}
            </div>
            {s.keputusan_slot_kosong && (
              <div className="rounded-lg bg-slate-50 p-2 text-xs">
                Keputusan slot kosong: <b>{KEPUTUSAN_SLOT[s.keputusan_slot_kosong as keyof typeof KEPUTUSAN_SLOT]}</b>
                {s.alasan_kosong && <div>Alasan: {s.alasan_kosong}</div>}
                {s.keputusan_slot_kosong === "dikosongkan" && <div>{s.disetujui_brand_oleh ? `Disetujui ${L.userName(s.disetujui_brand_oleh)}` : "Menunggu persetujuan Brand Approval"}</div>}
              </div>
            )}
          </dl>
          {canApprove && s.keputusan_slot_kosong === "dikosongkan" && !s.disetujui_brand_oleh && (
            <div className="mt-3"><ActionButton action={approveEmptyAction} fields={{ session_id: s.id }} kind="primary">Setujui slot dikosongkan</ActionButton></div>
          )}
        </Card>

        <Card title="Penugasan" className="lg:col-span-2">
          {multiHost && (
            <p className="mb-2 text-xs text-slate-500">Sesi multi-host: isi porsi jam tiap host (mis. Cella 2 jam + April 1 jam). Kosong = penuh satu sesi. Porsi tampil di tabel jadwal.</p>
          )}
          <Table head={["Nama", "Peran", "Porsi jam", "Status", "Fee", "Pelanggaran aturan", ""]} empty={!asg.length}>
            {asg.map((a) => {
              const vs = violations.filter((v) => v.assignment_id === a.id);
              const hasLogs = logs.some((l) => l.assignment_id === a.id && l.aktif);
              return (
                <tr key={a.id} className={isActiveAssignment(a) ? "" : "opacity-50"}>
                  <Td className="font-medium"><Link prefetch={false} href={`/orang/${a.user_id}`} className="hover:underline"><Orang nama={L.userName(a.user_id)} /></Link></Td>
                  <Td><IconLabel icon={a.peran === "host" ? Ikon.host : Ikon.op}>{a.peran.toUpperCase()}</IconLabel></Td>
                  <Td>
                    {canManage && isActiveAssignment(a) && a.peran === "host" && multiHost ? (
                      <Form action={porsiAction} className="flex items-center gap-1">
                        <input type="hidden" name="id" value={a.id} />
                        <input type="number" name="porsi_jam" step="0.5" min="0.5" defaultValue={a.porsi_jam ?? ""} placeholder="penuh" className={input + " w-20 min-w-20 py-1 text-xs"} aria-label="Porsi jam" />
                        <Submit kind="small">Simpan</Submit>
                      </Form>
                    ) : a.porsi_jam ? `${a.porsi_jam} jam` : "penuh"}
                  </Td>
                  <Td><StatusBadge status={a.status} /></Td>
                  <Td>
                    {(() => {
                      const f = feeOf(a.id);
                      if (!f) return <span className="text-xs text-slate-400">belum dihitung</span>;
                      const badge = <span className="inline-flex flex-col gap-0.5"><StatusBadge status={f.status} /><span className="text-[10px] text-slate-500">{f.nomor || "pengajuan"} · {f.jalur}</span></span>;
                      return canPay ? <Link prefetch={false} href={`/pembayaran/${f.id}`}>{badge}</Link> : badge;
                    })()}
                  </Td>
                  <Td>
                    <div className="space-y-1">
                      {vs.map((v) => (
                        <div key={v.id} className="text-xs">
                          <span className="text-amber-800">⚠ {v.pesan}</span>
                          {v.alasan_pengecualian ? (
                            <div className="text-emerald-700">Pengecualian: {v.alasan_pengecualian} ({L.userName(v.disetujui_oleh)})</div>
                          ) : canManage && isActiveAssignment(a) ? (
                            <Form action={exceptAction} className="mt-1 flex gap-1">
                              <input type="hidden" name="id" value={v.id} />
                              <input name="alasan" placeholder="Alasan pengecualian" className={input + " py-1 text-xs"} required />
                              <Submit kind="small">Simpan</Submit>
                            </Form>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </Td>
                  <Td>{canManage && isActiveAssignment(a) && !hasLogs && <ActionButton action={unassignAction} fields={{ id: a.id }} confirm="Batalkan penugasan ini?">Hapus</ActionButton>}</Td>
                </tr>
              );
            })}
          </Table>
        </Card>
      </div>

      {canManage && (
        <Card title="Edit jadwal: jam dan orang" className="mt-4">
          <p className="mb-3 text-xs text-slate-500">Bisa dipakai juga setelah jadwal terbit. Wajib alasan; perubahan tercatat di log audit dan diberitahukan ke orang yang terdampak. Bentrok ditolak; dampak ke fee/lembur ditampilkan sebelum disimpan.{week?.status === "terbit" ? " Jadwal minggu ini sudah terbit." : ""}</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Form action={editTimeAction} className="space-y-2 rounded-xl border border-slate-200 p-3">
              <input type="hidden" name="session_id" value={s.id} />
              <div className="text-sm font-semibold">Ubah jam sesi</div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Mulai"><input type="time" name="mulai" required defaultValue={wibParts(s.mulai_at).time} className={input} /></Field>
                <Field label="Selesai" hint="Lebih kecil dari mulai = hari berikutnya"><input type="time" name="selesai" required defaultValue={wibParts(s.selesai_at).time} className={input} /></Field>
              </div>
              <Field label="Alasan perubahan"><input name="alasan" required className={input} placeholder="mis. Payday diperpanjang brand" /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="konfirmasi" value="1" className="h-4 w-4 accent-link" /> Saya sudah memeriksa dampaknya</label>
              <Submit>Simpan jam</Submit>
            </Form>
            <div className="space-y-3">
              {active.map((a) => {
                const cands = (a.peran === "op" ? opCands : hostCands).filter((c) => c.userId !== a.user_id);
                const hasLogs = logs.some((l) => l.assignment_id === a.id && l.aktif);
                return (
                  <Form key={a.id} action={replaceAction} className="space-y-2 rounded-xl border border-slate-200 p-3">
                    <input type="hidden" name="id" value={a.id} />
                    <div className="text-sm font-semibold">Ganti {a.peran.toUpperCase()}: {L.userName(a.user_id)}</div>
                    {hasLogs ? <p className="text-xs text-slate-500">Sudah absen; tidak bisa diganti. Gunakan catatan manual.</p> : (
                      <>
                        <select name="user_id" required defaultValue="" className={input}>
                          <option value="" disabled>— Pilih pengganti —</option>
                          {cands.map((c) => (
                            <option key={c.userId} value={c.userId} disabled={c.errors.length > 0}>
                              {c.nama} · {c.status_kerja} · {num(c.jamMinggu, 1)} jam{c.warnings.length ? ` · ⚠${c.warnings.length}` : ""}{c.errors.length ? ` · ✖ ${c.errors[0]}` : ""}
                            </option>
                          ))}
                        </select>
                        <input name="alasan" required className={input} placeholder="Alasan penggantian" />
                        <Submit kind="secondary">Ganti</Submit>
                      </>
                    )}
                  </Form>
                );
              })}
              {!active.length && <p className="text-sm text-slate-500">Belum ada orang yang ditugaskan.</p>}
            </div>
          </div>
        </Card>
      )}

      {canManage && (needHost || needOp) && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {([["host", needHost, hostCands], ["op", needOp, opCands]] as const).filter(([, need]) => need).map(([peran, , cands]) => (
            <Card key={peran} title={`Tugaskan ${peran.toUpperCase()} — usulan sistem`}>
              {candError && <Alert tone="amber">{candError}</Alert>}
              <Form action={assignAction} className="space-y-2">
                <input type="hidden" name="session_id" value={s.id} />
                <input type="hidden" name="peran" value={peran} />
                <Field label="Pilih orang" hint="Diurutkan menurut ketersediaan, sertifikat, jam terpakai minggu ini, dan performa di brand.">
                  <select name="user_id" className={input} required defaultValue="">
                    <option value="" disabled>— Pilih —</option>
                    {cands.map((c) => (
                      <option key={c.userId} value={c.userId} disabled={c.errors.length > 0}>
                        {c.nama} · {c.status_kerja} · {c.ketersediaan || "ketersediaan ?"} · {num(c.jamMinggu, 1)} jam{c.sertifikat ? "" : " · tanpa sertifikat"}{c.warnings.length ? ` · ⚠${c.warnings.length}` : ""}{c.errors.length ? ` · ✖ ${c.errors[0]}` : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Alasan pengecualian (jika ada peringatan aturan)">
                  <input name="alasan" className={input} placeholder="Misalnya: host setuju, transport disediakan" />
                </Field>
                <Submit>Tugaskan</Submit>
              </Form>
              {cands.length > 0 && (
                <details className="mt-3 text-xs">
                  <summary className="cursor-pointer text-slate-500">Rincian {cands.length} kandidat</summary>
                  <ul className="mt-2 space-y-1">
                    {cands.slice(0, 15).map((c) => (
                      <li key={c.userId}>
                        <b>{c.nama}</b> — GMV/jam {c.gmvPerJam ? num(c.gmvPerJam) : "-"}
                        {c.errors.map((e, i) => <div key={i} className="text-rose-700">✖ {e}</div>)}
                        {c.warnings.map((w, i) => <div key={i} className="text-amber-700">⚠ {w.pesan}</div>)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          ))}
        </div>
      )}

      {canManage && kelas === "tanpa_op" && (
        <div className="mt-4"><Alert tone="blue">Host sudah terisi. OP tidak wajib, jadi slot ini tidak perlu keputusan slot kosong; OP bisa ditambahkan kapan saja.</Alert></div>
      )}

      {canManage && perluKeputusan(kelas) && (
        <Card title="Keputusan slot kosong" className="mt-4">
          <p className="mb-2 text-xs text-slate-500">Jadwal tidak bisa terbit sebelum setiap slot kosong diberi keputusan. &quot;Dikosongkan&quot; butuh persetujuan Brand Approval.</p>
          <Form action={decisionAction} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
            <input type="hidden" name="session_id" value={s.id} />
            <select name="keputusan" className={input} defaultValue={s.keputusan_slot_kosong || "cari_freelance"}>
              {Object.entries(KEPUTUSAN_SLOT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input name="alasan" className={input} placeholder="Alasan (misalnya kekurangan host, prioritas Shopee)" defaultValue={s.alasan_kosong} />
            <Submit>Simpan</Submit>
          </Form>
          <div className="mt-3"><ActionButton action={offerAction} fields={{ session_id: s.id }}>Tawarkan ulang ke freelance</ActionButton></div>
        </Card>
      )}

      {canManage && (
        <Card title="Batalkan slot" className="mt-4">
          <Form action={cancelSessionAction} className="flex flex-wrap gap-2" confirm="Batalkan slot ini? Semua penugasan ikut dibatalkan.">
            <input type="hidden" name="session_id" value={s.id} />
            <input name="alasan" className={input + " max-w-md"} placeholder="Alasan pembatalan" required />
            <Submit kind="danger">Batalkan slot</Submit>
          </Form>
        </Card>
      )}

      {week?.status === "terbit" && <div className="mt-4"><Alert tone="blue">Jadwal sudah terbit: setiap perubahan tercatat di log audit dan langsung dikirim ke orang yang terdampak.</Alert></div>}
      <p className="mt-4 text-xs text-slate-400">Dibuat {fmtDateTime(s.created_at)} · diperbarui {fmtDateTime(s.updated_at)}</p>
    </div>
  );
}
