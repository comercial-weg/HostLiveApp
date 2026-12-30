import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { can, isHostOrOp } from "@/lib/rbac";
import { loadLookups, sessionLabel } from "@/lib/domain/common";
import { LEAVE_RULES, isActiveAssignment } from "@/lib/domain/schedule";
import { addDays, fmtDate, fmtDateTime, todayWib } from "@/lib/time";
import { Card, Field, PageHeader, StatusBadge, Table, Td, input } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { acceptSwapAction, cancelLeaveAction, createLeaveAction, createSwapAction, decideLeaveAction, decideSwapAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function PengajuanPage() {
  const u = await requireUser("pengajuan");
  const [L, leaves, swaps, sessions, assignments] = await Promise.all([
    loadLookups(), all("leave_requests"), all("swap_requests"), all("live_sessions"), all("session_assignments"),
  ]);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const aMap = new Map(assignments.map((a) => [a.id, a]));
  const today = todayWib();
  const approver = can(u, "pengajuan", "S");
  const worker = isHostOrOp(u);
  const label = (assignmentId: string) => {
    const a = aMap.get(assignmentId);
    const s = a && sMap.get(a.session_id);
    return s ? sessionLabel(s, L) : "-";
  };
  const visibleBrand = (userId: string) =>
    u.brandIds === "all" || L.brandsOf(userId).some((b) => (u.brandIds as string[]).includes(b));

  const myUpcoming = assignments
    .filter((a) => a.user_id === u.id && isActiveAssignment(a) && ["dijadwalkan", "dikonfirmasi"].includes(a.status))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .filter(({ s }) => s && s.tanggal >= today && s.status !== "batal")
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));
  const myBrands = L.schedulableBrandsOf(u.id);
  const swapTargets = assignments
    .filter((a) => a.user_id !== u.id && isActiveAssignment(a) && ["dijadwalkan", "dikonfirmasi"].includes(a.status))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .filter(({ s }) => s && s.tanggal >= addDays(today, 1) && myBrands.includes(s.brand_id))
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at))
    .slice(0, 200);
  const colleagues = L.users.filter((x) => x.id !== u.id && x.status === "aktif" && L.rolesOf(x.id).some((r) => r.startsWith("host_") || r.startsWith("op_")) && L.schedulableBrandsOf(x.id).some((b) => myBrands.includes(b)));

  const myLeaves = leaves.filter((l) => l.user_id === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const mySwaps = swaps.filter((s) => aMap.get(s.from_assignment_id)?.user_id === u.id || s.to_user_id === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  type Step = { label: string; state: "done" | "current" | "todo" | "rejected" };
  const decided = (st: string): Step["state"] => (st === "disetujui" ? "done" : st === "ditolak" || st === "dibatalkan" ? "rejected" : "current");
  const lastLeave = myLeaves[0];
  const lastSwap = mySwaps[0];
  const lastItem = (() => {
    const useSwap = lastSwap && (!lastLeave || lastSwap.created_at > lastLeave.created_at);
    if (useSwap) {
      const rekan = !!lastSwap.disetujui_rekan_at;
      const steps: Step[] = [
        { label: "Diajukan", state: "done" },
        { label: "Rekan setuju", state: rekan ? "done" : lastSwap.status === "ditolak" ? "rejected" : "current" },
        { label: "Koordinator", state: rekan ? decided(lastSwap.status) : "todo" },
      ];
      return { title: `Tukar shift · ${label(lastSwap.from_assignment_id)}`, steps };
    }
    if (lastLeave) {
      const steps: Step[] = [{ label: "Diajukan", state: "done" }, { label: "Koordinator", state: decided(lastLeave.status) }];
      return { title: `${LEAVE_RULES[lastLeave.jenis as keyof typeof LEAVE_RULES]?.label ?? lastLeave.jenis} · ${lastLeave.assignment_id ? label(lastLeave.assignment_id) : fmtDate(lastLeave.tgl_mulai)}`, steps };
    }
    return null;
  })();
  // Spesifikasi B5: menu transport & makan Payday/Twindate hanya untuk host karyawan.
  const claimable = worker && L.rolesOf(u.id).includes("host_inhouse");
  const pendingLeaves = leaves.filter((l) => l.status === "diajukan" && l.user_id !== u.id && visibleBrand(l.user_id));
  const pendingSwaps = swaps.filter((s) => s.status === "diajukan" && visibleBrand(s.to_user_id));
  const history = leaves.filter((l) => l.status !== "diajukan" && visibleBrand(l.user_id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 30);

  return (
    <div>
      <PageHeader title="Izin, Libur, dan Tukar Shift" desc="Libur diajukan paling lambat H-7, izin H-2, sakit kapan saja (surat dokter bisa menyusul 2×24 jam), tukar shift H-1." />
      {worker && (
        <div className="mb-4 grid gap-4 lg:grid-cols-2">
          <Card title="Pilih jenis pengajuan">
            <ul className="grid gap-2">
              {[
                ["#form-izin", "Libur", `Paling lambat H-${LEAVE_RULES.libur.minHari} (${fmtDate(addDays(today, LEAVE_RULES.libur.minHari))} atau setelahnya)`],
                ["#form-izin", "Izin", `Paling lambat H-${LEAVE_RULES.izin.minHari} (${fmtDate(addDays(today, LEAVE_RULES.izin.minHari))} atau setelahnya)`],
                ["#form-izin", "Sakit / berhalangan mendadak", "Kapan saja, surat menyusul 2×24 jam"],
                ["#form-tukar", "Tukar shift", "Paling lambat H-1, rekan setuju dulu lalu Koordinator"],
                ...(claimable ? [["/pengajuan/payday", "Transport & makan Payday", "Untuk tanggal Payday/Twindate yang sudah Anda jalani"]] : []),
              ].map(([href, t, d]) => (
                <li key={t}>
                  <a href={href} className="flex min-h-[56px] items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50">
                    <span><span className="block font-semibold">{t}</span><span className="block text-xs text-slate-500">{d}</span></span>
                    <span aria-hidden className="text-slate-400">›</span>
                  </a>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Status terakhir">
            {!lastItem ? <p className="text-sm text-slate-500">Belum ada pengajuan.</p> : (
              <div>
                <div className="font-medium">{lastItem.title}</div>
                <ol className="mt-3 flex items-center gap-1 text-xs">
                  {lastItem.steps.map((st, i) => (
                    <li key={st.label} className="flex flex-1 items-center gap-1">
                      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold ${st.state === "done" ? "bg-emerald-600 text-white" : st.state === "rejected" ? "bg-rose-600 text-white" : st.state === "current" ? "bg-amber-400 text-amber-950" : "bg-slate-200 text-slate-500"}`}>{st.state === "done" ? "✓" : st.state === "rejected" ? "✕" : i + 1}</span>
                      <span className={st.state === "todo" ? "text-slate-400" : "text-slate-700"}>{st.label}</span>
                      {i < lastItem.steps.length - 1 && <span className="mx-1 h-px flex-1 bg-slate-200" aria-hidden />}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Card>
        </div>
      )}
      {worker && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Ajukan libur / izin / sakit" className="scroll-mt-20" id="form-izin">
            <Form action={createLeaveAction} className="space-y-3" resetOnSuccess>
              <Field label="Jenis">
                <select name="jenis" className={input} required>
                  {Object.entries(LEAVE_RULES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </Field>
              <Field label="Sesi tertentu (opsional)" hint="Kosongkan untuk rentang tanggal.">
                <select name="assignment_id" className={input} defaultValue="">
                  <option value="">— Rentang tanggal —</option>
                  {myUpcoming.map(({ a, s }) => <option key={a.id} value={a.id}>{sessionLabel(s, L)}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Tanggal mulai"><input type="date" name="tgl_mulai" className={input} /></Field>
                <Field label="Tanggal selesai"><input type="date" name="tgl_selesai" className={input} /></Field>
              </div>
              <Field label="Alasan"><textarea name="alasan" className={input} rows={2} /></Field>
              <Field label="Bukti (surat dokter/foto, opsional)"><input type="file" name="bukti" accept="image/*,application/pdf" className="text-sm" /></Field>
              <Submit>Kirim pengajuan</Submit>
            </Form>
          </Card>
          <Card title="Tukar shift" className="scroll-mt-20" id="form-tukar">
            <Form action={createSwapAction} className="space-y-3" resetOnSuccess>
              <Field label="Jadwal saya">
                <select name="from_assignment_id" className={input} required>
                  {myUpcoming.filter(({ s }) => s.tanggal >= addDays(today, 1)).map(({ a, s }) => <option key={a.id} value={a.id}>{sessionLabel(s, L)} ({a.peran.toUpperCase()})</option>)}
                </select>
              </Field>
              <Field label="Tukar dengan" hint="Pilih sesi rekan (bertukar) atau rekan saja (menggantikan Anda).">
                <select name="target" className={input} required defaultValue="">
                  <option value="" disabled>— Pilih —</option>
                  <optgroup label="Bertukar dengan sesi rekan">
                    {swapTargets.map(({ a, s }) => <option key={a.id} value={`a:${a.id}`}>{L.userName(a.user_id)} · {sessionLabel(s, L)} ({a.peran.toUpperCase()})</option>)}
                  </optgroup>
                  <optgroup label="Digantikan rekan">
                    {colleagues.map((c) => <option key={c.id} value={`u:${c.id}`}>{L.userName(c.id)}</option>)}
                  </optgroup>
                </select>
              </Field>
              <Submit>Kirim ke rekan</Submit>
            </Form>
          </Card>
        </div>
      )}

      {approver && (
        <div className="mt-5 space-y-4">
          <Card title={`Menunggu keputusan: izin/libur/sakit (${pendingLeaves.length})`}>
            <Table head={["Nama", "Jenis", "Tanggal / sesi", "Alasan", "Bukti", "Diajukan", ""]} empty={!pendingLeaves.length}>
              {pendingLeaves.map((l) => (
                <tr key={l.id}>
                  <Td className="font-medium">{L.userName(l.user_id)}</Td>
                  <Td>{l.jenis}</Td>
                  <Td>{l.assignment_id ? label(l.assignment_id) : `${fmtDate(l.tgl_mulai)}${l.tgl_selesai !== l.tgl_mulai ? " – " + fmtDate(l.tgl_selesai) : ""}`}</Td>
                  <Td>{l.alasan}</Td>
                  <Td>{l.bukti_url ? <a className="text-link underline" href={l.bukti_url} target="_blank">Lihat</a> : "-"}</Td>
                  <Td className="text-xs">{fmtDateTime(l.created_at)}</Td>
                  <Td>
                    <div className="flex gap-1">
                      <ActionButton action={decideLeaveAction} fields={{ id: l.id, keputusan: "setuju" }} kind="primary">Setujui</ActionButton>
                      <ActionButton action={decideLeaveAction} fields={{ id: l.id, keputusan: "tolak" }} kind="secondary" confirm="Tolak pengajuan ini?">Tolak</ActionButton>
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title={`Menunggu keputusan: tukar shift (${pendingSwaps.length})`}>
            <Table head={["Dari", "Sesi asal", "Ke", "Sesi tujuan", "Rekan setuju", ""]} empty={!pendingSwaps.length}>
              {pendingSwaps.map((s) => (
                <tr key={s.id}>
                  <Td>{L.userName(aMap.get(s.from_assignment_id)?.user_id ?? "")}</Td>
                  <Td>{label(s.from_assignment_id)}</Td>
                  <Td>{L.userName(s.to_user_id)}</Td>
                  <Td>{s.to_assignment_id ? label(s.to_assignment_id) : "(menggantikan)"}</Td>
                  <Td>{s.disetujui_rekan_at ? fmtDateTime(s.disetujui_rekan_at) : <span className="text-amber-700">belum</span>}</Td>
                  <Td>
                    <div className="flex gap-1">
                      {s.disetujui_rekan_at && <ActionButton action={decideSwapAction} fields={{ id: s.id, keputusan: "setuju" }} kind="primary">Setujui</ActionButton>}
                      <ActionButton action={decideSwapAction} fields={{ id: s.id, keputusan: "tolak" }} kind="secondary">Tolak</ActionButton>
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      )}

      {worker && (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <Card title="Pengajuan saya">
            <Table head={["Jenis", "Tanggal", "Status", ""]} empty={!myLeaves.length}>
              {myLeaves.map((l) => (
                <tr key={l.id}>
                  <Td>{l.jenis}</Td>
                  <Td>{l.assignment_id ? label(l.assignment_id) : fmtDate(l.tgl_mulai)}</Td>
                  <Td><StatusBadge status={l.status} /></Td>
                  <Td>{l.status === "diajukan" && <ActionButton action={cancelLeaveAction} fields={{ id: l.id }}>Batalkan</ActionButton>}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Tukar shift saya">
            <Table head={["Sesi", "Rekan", "Status", ""]} empty={!mySwaps.length}>
              {mySwaps.map((s) => {
                const incoming = s.to_user_id === u.id;
                return (
                  <tr key={s.id}>
                    <Td>{label(s.from_assignment_id)}{s.to_assignment_id ? <div className="text-xs text-slate-500">⇄ {label(s.to_assignment_id)}</div> : null}</Td>
                    <Td>{incoming ? `Dari ${L.userName(aMap.get(s.from_assignment_id)?.user_id ?? "")}` : L.userName(s.to_user_id)}</Td>
                    <Td><StatusBadge status={s.status} />{s.disetujui_rekan_at && s.status === "diajukan" ? <div className="text-xs text-slate-500">rekan setuju</div> : null}</Td>
                    <Td>{incoming && s.status === "diajukan" && !s.disetujui_rekan_at && <ActionButton action={acceptSwapAction} fields={{ id: s.id }} kind="primary">Setuju</ActionButton>}</Td>
                  </tr>
                );
              })}
            </Table>
          </Card>
        </div>
      )}

      {!worker && (
        <Card title="Riwayat keputusan" className="mt-5">
          <Table head={["Nama", "Jenis", "Tanggal", "Status", "Oleh"]} empty={!history.length}>
            {history.map((l) => (
              <tr key={l.id}>
                <Td>{L.userName(l.user_id)}</Td>
                <Td>{l.jenis}</Td>
                <Td>{fmtDate(l.tgl_mulai)}</Td>
                <Td><StatusBadge status={l.status} /></Td>
                <Td>{L.userName(l.approver_id)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  );
}
