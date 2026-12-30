import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all, where } from "@/lib/db";
import { loadLookups, sessionNumber } from "@/lib/domain/common";
import {
  EVENT_TYPES, REPORT_FIELDS, TRAFFIC_SOURCES, computeMetrics, isShopee, liveCostPerGmv,
  MAX_BUKTI_LAPORAN, MIN_BUKTI_WAJIB, reportForSession, screenshotRequired, sessionAccess, slotAverages, slotKey,
} from "@/lib/domain/tracker";
import { getSettings } from "@/lib/settings";
import { Alert, Card, PageHeader, StatusBadge, input, btn } from "@/components/ui";
import { Form, Submit, ActionButton } from "@/components/form";
import { fmtDate, fmtDateTime, fmtRange, fmtTime, wibParts } from "@/lib/time";
import { AnomalyNotice, Evidence, MetricsGrid, ReportValues } from "../../../tracker/_view";
import { addEventAction, confirmReportAction, saveReportAction } from "./actions";
import { OcrInput, OcrPanel, OcrProvider, OcrSelect, OcrTag } from "./ocr";
import { ocrEnabled } from "@/lib/ocr";
import { ReportSteps, ReviewSummary, Step } from "./steps";

export const dynamic = "force-dynamic";

function toLocal(iso: string) {
  if (!iso) return "";
  const p = wibParts(iso);
  return `${p.date}T${p.time}`;
}

export default async function LaporanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser("tracker");
  let access;
  try {
    access = await sessionAccess(u, id);
  } catch (e) {
    return <Alert tone="red">{e instanceof Error ? e.message : String(e)}</Alert>;
  }
  const { session, assignments, mine, verifier, canFill } = access;
  const [L, report, settings, products, allSessions, allReports, events] = await Promise.all([
    loadLookups(),
    reportForSession(id),
    getSettings(),
    where("products", (p) => p.brand_id === session.brand_id && p.aktif !== false),
    all("live_sessions"),
    all("live_reports"),
    where("live_events", (e) => e.session_id === id),
  ]);
  const evidence = report ? await where("report_evidence", (e) => e.report_id === report.id) : [];
  const reportProducts = report ? (await where("live_report_products", (p) => p.report_id === report.id)).sort((a, b) => (a.peringkat ?? 0) - (b.peringkat ?? 0)) : [];
  const status = report?.status ?? "belum_diisi";
  const editable = canFill && (["belum_diisi", "draf", "dikembalikan"].includes(status) || (status === "diajukan" && verifier));
  const shopee = isShopee(L, session.platform_id);
  const shotRequired = await screenshotRequired(session, report);
  const now = Date.now();
  const end = new Date(session.selesai_at).getTime();
  const lateMs = Number(settings.tracker_batas_menit) * 60_000;
  const live = now >= new Date(session.mulai_at).getTime() - 30 * 60_000 && now <= end + 30 * 60_000;
  const canConfirm = report?.status === "diajukan" && !report.dikonfirmasi_oleh && (Boolean(mine) || verifier) && report.diisi_oleh !== u.id;
  const sesMap = new Map(allSessions.map((s) => [s.id, s]));
  const slotAvg = slotAverages(allReports, sesMap).get(slotKey(session)) ?? null;
  const metrics = report && report.gmv !== null ? computeMetrics(report, session, { slotAvgGmvJam: slotAvg }) : null;
  const cost = report ? await liveCostPerGmv(u, id) : null;
  const showCost = cost !== null;
  const v = (k: string) => {
    const val = report?.[k as keyof typeof report];
    return val === null || val === undefined ? "" : String(val);
  };
  const trafik = (report?.sumber_trafik ?? {}) as Record<string, number | null>;
  const sameDay = allSessions.filter((s) => s.tanggal === session.tanggal);
  const required = REPORT_FIELDS.filter((f) => !f.optional && f.required !== "iklan");
  const optional = REPORT_FIELDS.filter((f) => f.optional);
  const ocrInitial = Object.fromEntries(
    Object.entries(report?.ocr_fields && typeof report.ocr_fields === "object" ? (report.ocr_fields as Record<string, unknown>) : {}).map(([k, val]) => [k, String(val)]),
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader
        title="Laporan sesi"
        desc={
          <>
            {L.brandName(session.brand_id)} · {L.platformName(session.platform_id)} · Sesi {sessionNumber(session, sameDay)} {fmtRange(session.mulai_at, session.selesai_at)} · {fmtDate(session.tanggal, true)}
          </>
        }
        actions={<Link prefetch={false} href={`/sesi/${id}/checklist`} className="text-sm text-link hover:underline">Checklist →</Link>}
      />
      <Card>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div><dt className="text-xs text-slate-500">Studio</dt><dd>{L.studioName(session.studio_id)}</dd></div>
          <div><dt className="text-xs text-slate-500">Status laporan</dt><dd><StatusBadge status={status} /></dd></div>
          <div><dt className="text-xs text-slate-500">Host</dt><dd>{assignments.filter((a) => a.peran === "host").map((a) => L.userName(a.user_id)).join(", ") || "-"}</dd></div>
          <div><dt className="text-xs text-slate-500">OP</dt><dd>{assignments.filter((a) => a.peran === "op").map((a) => L.userName(a.user_id)).join(", ") || "-"}</dd></div>
          {report?.diisi_oleh && <div><dt className="text-xs text-slate-500">Diisi oleh</dt><dd>{L.userName(report.diisi_oleh)}{report.diajukan_at ? ` · ${fmtDateTime(report.diajukan_at)}` : ""}</dd></div>}
          {report?.dikonfirmasi_oleh && <div><dt className="text-xs text-slate-500">Dikonfirmasi</dt><dd>{L.userName(report.dikonfirmasi_oleh)}</dd></div>}
          {report?.verified_by && <div><dt className="text-xs text-slate-500">Diverifikasi</dt><dd>{L.userName(report.verified_by)} · {fmtDateTime(report.verified_at)}</dd></div>}
        </dl>
      </Card>

      {status === "dikembalikan" && report?.catatan_verifikasi && <Alert tone="amber"><b>Dikembalikan Koordinator:</b> {report.catatan_verifikasi}</Alert>}
      <AnomalyNotice r={report} />
      {status === "diverifikasi" && (
        <Alert tone="green">
          Laporan sudah diverifikasi dan terkunci. Jika ada angka yang salah, ajukan koreksi lewat{" "}
          <Link prefetch={false} className="underline" href={`/penyesuaian/baru?report=${report!.id}&jenis=koreksi_tracker`}>Catatan Manual</Link>.
        </Alert>
      )}
      {editable && now > end + lateMs && status !== "diajukan" && (
        <Alert tone="amber">Sudah lewat {settings.tracker_batas_menit} menit setelah sesi; laporan akan ditandai terlambat.</Alert>
      )}
      {canConfirm && (
        <Card title="Konfirmasi rekan bertugas">
          <p className="mb-2 text-sm text-slate-600">Laporan diisi {L.userName(report!.diisi_oleh)}. Cek angka di bawah, lalu konfirmasi jika sudah benar.</p>
          <ReportValues r={report!} />
          <div className="mt-3">
            <ActionButton action={confirmReportAction} fields={{ session_id: id }} kind="primary">Angka sudah benar, konfirmasi</ActionButton>
          </div>
        </Card>
      )}

      {canFill && live && status !== "diverifikasi" && (
        <Card title="Catat kejadian saat live">
          <div className="grid grid-cols-2 gap-2">
            {EVENT_TYPES.map((e) => (
              <Form key={e.key} action={addEventAction} className="contents">
                <input type="hidden" name="session_id" value={id} />
                <input type="hidden" name="jenis" value={e.key} />
                <div className="flex flex-col gap-1 rounded-lg border border-slate-200 p-2">
                  {"product" in e && e.product && products.length > 0 && (
                    <select name="product_id" className={input + " py-1 text-xs"} defaultValue="">
                      <option value="">Produk…</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
                    </select>
                  )}
                  <Submit kind="secondary" className="w-full py-3">{e.label}</Submit>
                </div>
              </Form>
            ))}
          </div>
          {events.length > 0 && (
            <ul className="mt-3 space-y-0.5 text-xs text-slate-600">
              {events.sort((a, b) => a.waktu.localeCompare(b.waktu)).map((e) => (
                <li key={e.id}>{fmtTime(e.waktu)} · {EVENT_TYPES.find((t) => t.key === e.jenis)?.label ?? e.jenis}{e.product_id ? ` · ${products.find((p) => p.id === e.product_id)?.nama ?? ""}` : ""} · {L.userName(e.user_id)}</li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {editable ? (
        <Card title="Angka akhir dari dashboard live">
          <Form action={saveReportAction} className="space-y-4">
            <input type="hidden" name="session_id" value={id} />
            <OcrProvider initial={ocrInitial} evidenceCount={evidence.length}>
            <ReportSteps storageKey={`hl_laporan_${id}`} savedAt={report?.updated_at ?? ""}>
            <Step n={1}>
            {/* Panel baca foto hanya tampil bila ANTHROPIC_API_KEY diisi; tanpa itu form murni manual. */}
            {ocrEnabled() && (
              <OcrPanel
                sessionId={id}
                enabled
                labels={Object.fromEntries(REPORT_FIELDS.map((f) => [f.key, f.label]))}
                evidenceSlots={MAX_BUKTI_LAPORAN - evidence.length}
              />
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="mb-1 block text-xs font-medium text-slate-600">Mulai siaran aktual *</span>
                <input type="datetime-local" name="mulai_aktual" className={input} defaultValue={toLocal(report?.mulai_aktual || session.mulai_at)} /></label>
              <label className="block"><span className="mb-1 block text-xs font-medium text-slate-600">Selesai siaran aktual *</span>
                <input type="datetime-local" name="selesai_aktual" className={input} defaultValue={toLocal(report?.selesai_aktual || session.selesai_at)} /></label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {required.map((f) => {
                const req = f.required === true || (f.required === "shopee" && shopee);
                const dflt = f.key === "menit_gangguan" || f.key === "jumlah_peringatan" ? v(f.key) || "0" : v(f.key);
                return (
                  <label key={f.key} className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600">{f.label}{req ? " *" : ""}<OcrTag names={[f.key]} /></span>
                    <OcrInput type="number" inputMode="numeric" min={0} step="any" name={f.key} className={input} defaultValue={dflt} />
                  </label>
                );
              })}
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="ada_iklan" defaultChecked={(report?.biaya_iklan ?? 0) > 0} className="h-4 w-4 accent-link" />
                Sesi ini memakai iklan (GMV Max / Shopee Ads)
              </label>
              <label className="mt-2 block"><span className="mb-1 block text-xs font-medium text-slate-600">Biaya iklan live (Rp) — wajib jika ada iklan</span>
                <input type="number" min={0} step="any" name="biaya_iklan" className={input} defaultValue={v("biaya_iklan")} /></label>
            </div>
            </Step>
            <Step n={2}>
            <fieldset>
              <legend className="mb-1 text-xs font-medium text-slate-600">3 produk terlaris (dari katalog){products.length ? " *" : ""}<OcrTag names={["produk_1", "produk_2", "produk_3", "qty_1", "qty_2", "qty_3", "gmvp_1", "gmvp_2", "gmvp_3"]} /></legend>
              {products.length === 0 && <p className="text-xs text-slate-400">Belum ada produk brand ini di data master.</p>}
              {products.length > 0 && [1, 2, 3].map((i) => {
                const cur = reportProducts[i - 1];
                return (
                  <div key={i} className="mb-2 grid grid-cols-[1fr_5rem_7rem] gap-2">
                    <OcrSelect name={`produk_${i}`} className={input} defaultValue={cur?.product_id ?? ""}>
                      <option value="">#{i} pilih produk</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.nama}{p.sku ? ` (${p.sku})` : ""}</option>)}
                    </OcrSelect>
                    <OcrInput name={`qty_${i}`} type="number" min={0} placeholder="Qty" className={input} defaultValue={cur?.qty ?? ""} />
                    <OcrInput name={`gmvp_${i}`} type="number" min={0} placeholder="GMV" className={input} defaultValue={cur?.gmv ?? ""} />
                  </div>
                );
              })}
            </fieldset>
            <details className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">Metrik opsional</summary>
              <div className="mt-3 grid grid-cols-2 gap-3">
                {optional.map((f) => (
                  <label key={f.key} className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600">{f.label}<OcrTag names={[f.key]} /></span>
                    <OcrInput type="number" min={0} step="any" name={f.key} className={input} defaultValue={v(f.key)} />
                  </label>
                ))}
              </div>
              <div className="mt-3 text-xs font-medium text-slate-600">Sumber trafik</div>
              <div className="mt-1 grid grid-cols-2 gap-3">
                {TRAFFIC_SOURCES.map((t) => (
                  <label key={t.key} className="block">
                    <span className="mb-1 block text-xs text-slate-500">{t.label}</span>
                    <input type="number" min={0} max={100} step="any" name={`trafik_${t.key}`} className={input} defaultValue={trafik[t.key] ?? ""} />
                  </label>
                ))}
              </div>
            </details>
            <label className="block"><span className="mb-1 block text-xs font-medium text-slate-600">Catatan (kendala, pertanyaan penonton, saran produk)</span>
              <textarea name="catatan" rows={2} className={input} defaultValue={report?.catatan ?? ""} /></label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600">Screenshot dashboard sesi (maks. {MAX_BUKTI_LAPORAN}, termasuk foto di atas){shotRequired ? ` — wajib minimal ${MIN_BUKTI_WAJIB}: ringkasan + daftar produk` : " — opsional"}</span>
              <input type="file" name="screenshot" accept="image/*" multiple className="block w-full text-sm" />
            </label>
            {evidence.length > 0 && <Evidence items={evidence} />}
            </Step>
            <Step n={3}>
            <ReviewSummary fields={required.map((f) => ({ key: f.key, label: f.label, required: f.required === true || (f.required === "shopee" && shopee) }))} />
            <div className="flex gap-2">
              <Submit kind="secondary" name="submit" value="0" className="flex-1">Simpan draf</Submit>
              <Submit name="submit" value="1" className="flex-1">Ajukan laporan</Submit>
            </div>
            <p className="text-xs text-slate-400">* wajib saat mengajukan. Angka dicek otomatis (pembeli ≤ pesanan, peak ≤ penonton, rentang GMV, dll.); angka di luar batas anomali di Pengaturan diberi peringatan.</p>
            </Step>
            </ReportSteps>
            </OcrProvider>
          </Form>
        </Card>
      ) : (
        report && (
          <Card title="Angka laporan">
            <ReportValues r={report} />
            {reportProducts.length > 0 && (
              <div className="mt-3 text-sm">
                <div className="text-xs text-slate-500">Produk terlaris</div>
                <ol className="list-decimal pl-5">
                  {reportProducts.map((p) => <li key={p.id}>{products.find((x) => x.id === p.product_id)?.nama ?? p.product_id} · {p.qty ?? "-"} pcs</li>)}
                </ol>
              </div>
            )}
            {report.catatan && <p className="mt-2 text-sm text-slate-600">Catatan: {report.catatan}</p>}
            <div className="mt-3"><Evidence items={evidence} /></div>
          </Card>
        )
      )}
      {!canFill && !report && <Alert tone="blue">Belum ada laporan untuk sesi ini.</Alert>}

      {metrics && (
        <Card title="Metrik hitungan sistem">
          <MetricsGrid m={metrics} cost={showCost ? cost : undefined} />
        </Card>
      )}
      {verifier && report && ["diajukan", "dikembalikan"].includes(report.status) && (
        <Link prefetch={false} href={`/tracker/${id}`} className={btn.secondary}>Buka di layar verifikasi →</Link>
      )}
    </div>
  );
}
