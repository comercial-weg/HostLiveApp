import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canApprove } from "@/lib/nav";
import { loadLookups } from "@/lib/domain/common";
import { APPROVAL_LABEL, loadApprovals, type ApprovalCard, type ApprovalType } from "@/lib/domain/approvals";
import { Badge, Card, PageHeader, btn, cx, input } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { weekAction } from "../jadwal/actions";
import { decideLeaveAction, decideSwapAction } from "../pengajuan/actions";
import { decideAdjAction } from "../penyesuaian/actions";

export const dynamic = "force-dynamic";

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return `${m} mnt`;
  if (m < 60 * 24) return `${Math.round(m / 60)} jam`;
  return m < 60 * 48 ? "kemarin" : `${Math.round(m / 1440)} hari`;
}

/** Field dan aksi per jenis: semua memakai server action halaman asalnya. */
function decision(c: ApprovalCard) {
  switch (c.type) {
    case "jadwal": return { action: weekAction, ok: { week_id: c.id, op: "setujui" }, no: { week_id: c.id, op: "revisi" }, reason: "catatan", noLabel: "Minta revisi" };
    case "izin": return { action: decideLeaveAction, ok: { id: c.id, keputusan: "setuju" }, no: { id: c.id, keputusan: "tolak" }, reason: "alasan", noLabel: "Tolak" };
    case "tukar": return { action: decideSwapAction, ok: { id: c.id, keputusan: "setuju" }, no: { id: c.id, keputusan: "tolak" }, reason: "alasan", noLabel: "Tolak" };
    case "catatan": return { action: decideAdjAction, ok: { id: c.id, keputusan: "disetujui" }, no: { id: c.id, keputusan: "ditolak" }, reason: "catatan", noLabel: "Tolak" };
    default: return null;
  }
}

/** Pusat approval (Brief UI/UX F7, M9): Setujui/Tolak langsung di kartu; tolak wajib alasan. */
export default async function ApprovalPage({ searchParams }: { searchParams: Promise<{ jenis?: string }> }) {
  const u = await requireUser();
  if (!canApprove(u)) redirect("/?ditolak=1");
  const sp = await searchParams;
  const L = await loadLookups();
  const all = await loadApprovals(u, L);
  const jenis = (Object.keys(APPROVAL_LABEL) as ApprovalType[]).includes(sp.jenis as ApprovalType) ? (sp.jenis as ApprovalType) : "";
  const cards = jenis ? all.filter((c) => c.type === jenis) : all;
  const count = (t: ApprovalType) => all.filter((c) => c.type === t).length;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Approval" desc="Semua yang menunggu keputusan Anda, yang paling lama menunggu di atas. Keputusan langsung mengirim notifikasi dan tercatat di log audit." />
      <nav className="flex flex-wrap gap-1" aria-label="Jenis">
        <Link prefetch={false} href="/approval" className={cx(!jenis ? btn.primary : btn.secondary)}>Semua · {all.length}</Link>
        {(Object.keys(APPROVAL_LABEL) as ApprovalType[]).filter((t) => count(t)).map((t) => (
          <Link key={t} prefetch={false} href={`/approval?jenis=${t}`} className={cx(jenis === t ? btn.primary : btn.secondary)}>{APPROVAL_LABEL[t]} · {count(t)}</Link>
        ))}
      </nav>
      {cards.length === 0 && <Card><p className="py-6 text-center text-sm text-slate-500">Tidak ada yang menunggu keputusan Anda.</p></Card>}
      {cards.map((c) => {
        const d = c.inline ? decision(c) : null;
        return (
          <Card key={c.key}>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{APPROVAL_LABEL[c.type]} · dari {c.from || "-"} · {ago(c.at)}</div>
            <Link prefetch={false} href={c.href} className="mt-1 block text-base font-semibold hover:underline">{c.title}</Link>
            <div className="text-sm text-slate-600">{c.sub}</div>
            {c.detail && <p className="mt-1 text-sm text-slate-500">Alasan: {c.detail}</p>}
            {d ? (
              <div className="mt-3 grid grid-cols-2 items-start gap-2">
                <details className="[&[open]]:col-span-2 [&[open]+form]:hidden">
                  <summary className={cx(btn.secondary, "w-full cursor-pointer list-none")}>{d.noLabel}</summary>
                  <Form action={d.action} className="mt-2 space-y-2">
                    {Object.entries(d.no).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                    <textarea name={d.reason} required rows={2} className={input} placeholder="Alasan (wajib, dikirim ke pengaju)" />
                    <Submit kind="danger" className="w-full">Kirim penolakan</Submit>
                  </Form>
                </details>
                <Form action={d.action}>
                  {Object.entries(d.ok).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                  <Submit className="w-full">Setujui</Submit>
                </Form>
              </div>
            ) : (
              <div className="mt-3 flex items-center justify-between gap-2">
                <Badge tone="amber">Buka rincian dokumen dulu</Badge>
                <Link prefetch={false} href={c.href} className={btn.primary}>Tinjau</Link>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
