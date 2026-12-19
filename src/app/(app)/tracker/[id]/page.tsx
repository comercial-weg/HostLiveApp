import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, where } from "@/lib/db";
import { hasRole } from "@/lib/rbac";
import { loadLookups, sessionLabel } from "@/lib/domain/common";
import { EVENT_TYPES, activeAssignments, computeMetrics, isTrackerVerifier, liveCostPerGmv, reportForSession, slotAverages, slotKey, checklistItems } from "@/lib/domain/tracker";
import { Alert, Card, PageHeader, StatusBadge, input } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { fmtDateTime, fmtTime } from "@/lib/time";
import { AnomalyNotice, Evidence, MetricsGrid, ReportBadges, ReportValues } from "../_view";
import { requestScreenshotAction, returnAction, verifyAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function TrackerDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser("tracker");
  if (!hasRole(u, "super_admin", "manager", "koordinator", "brand_approval")) redirect("/");
  const [L, sessions, reports, assignments] = await Promise.all([loadLookups(), all("live_sessions"), all("live_reports"), all("session_assignments")]);
  const s = sessions.find((x) => x.id === id);
  if (!s || (u.brandIds !== "all" && !u.brandIds.includes(s.brand_id))) return <Alert tone="red">Sesi tidak ditemukan atau di luar akses Anda.</Alert>;
  const r = await reportForSession(id);
  const asg = activeAssignments(assignments, id);
  const hasOp = asg.some((a) => a.peran === "op");
  const verifier = isTrackerVerifier(u);
  const avg = slotAverages(reports, new Map(sessions.map((x) => [x.id, x]))).get(slotKey(s)) ?? null;
  const [evidence, products, rp, events, checklists] = await Promise.all([
    r ? where("report_evidence", (e) => e.report_id === r.id) : Promise.resolve([]),
    where("products", (p) => p.brand_id === s.brand_id),
    r ? where("live_report_products", (p) => p.report_id === r.id) : Promise.resolve([]),
    where("live_events", (e) => e.session_id === id),
    where("prelive_checklists", (c) => c.session_id === id),
  ]);
  const cost = r ? await liveCostPerGmv(u, id) : null;
  const m = r && r.gmv !== null ? computeMetrics(r, s, { slotAvgGmvJam: avg }) : null;
  const pra = checklists.find((c) => c.jenis === "pra_live");

  return (
    <div className="space-y-4">
      <PageHeader title="Verifikasi laporan" desc={`${sessionLabel(s, L)} · ${L.studioName(s.studio_id)}`} actions={<Link prefetch={false} href="/tracker" className="text-sm text-indigo-700 hover:underline">← Kembali ke antrian</Link>} />
      <Card>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Status: <StatusBadge status={r?.status ?? "belum_diisi"} /> <ReportBadges r={r} hasOp={hasOp} />
        </div>
        <div className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          <div>Bertugas: {asg.map((a) => `${L.userName(a.user_id)} (${a.peran.toUpperCase()}, ${a.status.replace(/_/g, " ")})`).join(", ") || "-"}</div>
          {r && <div>Diisi: {L.userName(r.diisi_oleh)}{r.diajukan_at ? ` · ${fmtDateTime(r.diajukan_at)}` : ""}</div>}
          {r && hasOp && <div>Konfirmasi rekan: {r.dikonfirmasi_oleh ? L.userName(r.dikonfirmasi_oleh) : <b className="text-amber-700">belum</b>}</div>}
          {r?.verified_by && <div>Diverifikasi: {L.userName(r.verified_by)} · {fmtDateTime(r.verified_at)}</div>}
        </div>
      </Card>
      <AnomalyNotice r={r} />
      {r?.catatan_verifikasi && <Alert tone="blue">Catatan verifikasi: {r.catatan_verifikasi}</Alert>}
      {!r && <Alert>Belum ada laporan untuk sesi ini.</Alert>}
      {r && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Angka laporan" className="lg:col-span-2">
            <ReportValues r={r} />
            {rp.length > 0 && (
              <div className="mt-3 text-sm">
                <div className="text-xs text-slate-500">Produk terlaris</div>
                <ol className="list-decimal pl-5">{rp.sort((a, b) => (a.peringkat ?? 0) - (b.peringkat ?? 0)).map((p) => <li key={p.id}>{products.find((x) => x.id === p.product_id)?.nama ?? p.product_id} · {p.qty ?? "-"} pcs</li>)}</ol>
              </div>
            )}
            {r.catatan && <p className="mt-2 text-sm text-slate-600">Catatan pengisi: {r.catatan}</p>}
          </Card>
          <Card title="Bukti screenshot">
            <Evidence items={evidence} />
            {verifier && r.status !== "diverifikasi" && (
              <div className="mt-3"><ActionButton action={requestScreenshotAction} fields={{ report_id: r.id }}>Minta screenshot</ActionButton></div>
            )}
          </Card>
        </div>
      )}
      {m && <Card title="Metrik hitungan sistem"><MetricsGrid m={m} cost={cost !== null ? cost : undefined} /></Card>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Checklist sebelum live">
          {pra ? (
            <div className="text-sm">
              <StatusBadge status={pra.status} /> oleh {L.userName(pra.diisi_oleh)} · {fmtDateTime(pra.selesai_at)}
              <ul className="mt-2 grid grid-cols-2 gap-1 text-xs">
                {checklistItems("pra_live", false).filter((i) => i.key in ((pra.item ?? {}) as object)).map((i) => (
                  <li key={i.key}>{((pra.item ?? {}) as Record<string, boolean>)[i.key] ? "✅" : "❌"} {i.label}</li>
                ))}
              </ul>
              {pra.kendala && <p className="mt-2 text-amber-800">Kendala: {pra.kendala}</p>}
            </div>
          ) : <p className="text-sm text-slate-400">Belum diisi.</p>}
        </Card>
        <Card title="Kejadian saat live">
          {events.length ? (
            <ul className="space-y-0.5 text-sm">
              {events.sort((a, b) => a.waktu.localeCompare(b.waktu)).map((e) => (
                <li key={e.id}>{fmtTime(e.waktu)} · {EVENT_TYPES.find((t) => t.key === e.jenis)?.label ?? e.jenis}{e.product_id ? ` · ${products.find((p) => p.id === e.product_id)?.nama ?? ""}` : ""}</li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-400">Tidak ada kejadian tercatat.</p>}
        </Card>
      </div>
      {verifier && r?.status === "diajukan" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Verifikasi">
            <Form action={verifyAction} className="space-y-2">
              <input type="hidden" name="report_id" value={r.id} />
              {hasOp && !r.dikonfirmasi_oleh && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="override" className="mt-0.5 h-4 w-4 accent-indigo-600" />
                  Verifikasi tanpa konfirmasi rekan bertugas (jalur manual, tercatat di laporan)
                </label>
              )}
              <Submit>Verifikasi & kunci laporan</Submit>
            </Form>
          </Card>
          <Card title="Kembalikan untuk diperbaiki">
            <Form action={returnAction} className="space-y-2">
              <input type="hidden" name="report_id" value={r.id} />
              <textarea name="catatan" rows={2} className={input} placeholder="Alasan / bagian yang perlu diperbaiki" required />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="minta_screenshot" className="h-4 w-4 accent-indigo-600" /> Wajibkan screenshot</label>
              <Submit kind="danger">Kembalikan</Submit>
            </Form>
          </Card>
        </div>
      )}
      {r?.status === "diverifikasi" && (
        <Alert tone="green">Laporan terkunci. Koreksi lewat <Link prefetch={false} className="underline" href={`/penyesuaian/baru?report=${r.id}&jenis=koreksi_tracker`}>Catatan Manual</Link>.</Alert>
      )}
    </div>
  );
}
