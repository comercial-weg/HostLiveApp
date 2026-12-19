import { Row } from "@/lib/db";
import { Metrics, METRIC_LABELS, PERCENT_METRICS, REPORT_FIELDS, anomaliOf } from "@/lib/domain/tracker";
import { Alert, Badge, num, pct, rupiah } from "@/components/ui";
import { fmtTime } from "@/lib/time";

const RUPIAH_METRICS = new Set(["gmv_jam", "gpm", "aov"]);

export function fmtMetric(k: string, v: number | null) {
  if (v === null || v === undefined) return "-";
  if (PERCENT_METRICS.has(k)) return pct(v);
  if (RUPIAH_METRICS.has(k)) return rupiah(v);
  if (k === "indeks_slot") return num(v, 0);
  return num(v, 2);
}

export function MetricsGrid({ m, cost }: { m: Metrics; cost?: number | null }) {
  const keys = Object.keys(METRIC_LABELS) as (keyof Metrics)[];
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-4">
      <div className="rounded-lg bg-slate-50 px-3 py-2">
        <dt className="text-xs text-slate-500">Durasi siaran</dt>
        <dd className="font-semibold">{num(m.jam, 2)} jam</dd>
      </div>
      {keys.map((k) => (
        <div key={k} className="rounded-lg bg-slate-50 px-3 py-2">
          <dt className="text-xs text-slate-500">{METRIC_LABELS[k]}</dt>
          <dd className="font-semibold">{fmtMetric(k, m[k] as number | null)}</dd>
        </div>
      ))}
      {cost !== undefined && (
        <div className="rounded-lg bg-amber-50 px-3 py-2">
          <dt className="text-xs text-amber-700">Biaya live per GMV</dt>
          <dd className="font-semibold">{cost === null ? "-" : pct(cost)}</dd>
        </div>
      )}
    </dl>
  );
}

/** Revisi #7: isian yang nilainya berasal dari baca foto dashboard. */
export function ocrFieldsOf(r: Pick<Row<"live_reports">, "ocr_fields"> | undefined): Record<string, unknown> {
  const o = r?.ocr_fields;
  return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
}

export function ReportValues({ r }: { r: Row<"live_reports"> }) {
  const ocr = ocrFieldsOf(r);
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
      <div>
        <dt className="text-xs text-slate-500">Siaran aktual</dt>
        <dd>{r.mulai_aktual ? `${fmtTime(r.mulai_aktual)}–${fmtTime(r.selesai_aktual)}` : "-"}</dd>
      </div>
      {REPORT_FIELDS.filter((f) => !f.optional || r[f.key] !== null).map((f) => (
        <div key={f.key}>
          <dt className="text-xs text-slate-500">
            {f.label}
            {f.key in ocr && <span title="Angka dari baca foto dashboard (tidak diubah manual)" className="ml-1 rounded bg-violet-100 px-1 text-[10px] font-semibold text-violet-700">OCR</span>}
          </dt>
          <dd className="tabular-nums">{f.key === "gmv" || f.key === "biaya_iklan" ? rupiah(r[f.key] as number) : num(r[f.key] as number)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AnomalyNotice({ r }: { r?: Row<"live_reports"> }) {
  const a = anomaliOf(r);
  if (!a.temuan?.length && !a.diminta_screenshot) return null;
  return (
    <Alert tone="amber">
      {a.temuan?.length ? (
        <div>
          <b>Anomali:</b>{" "}
          {a.temuan.map((t) => `${t.metrik} ${num(t.nilai)} (${num(t.rasio, 2)}× rata-rata 4 minggu ${num(t.rata)})`).join("; ")}
        </div>
      ) : null}
      {a.diminta_screenshot && <div>Koordinator meminta screenshot untuk laporan ini.</div>}
    </Alert>
  );
}

export function ReportBadges({ r, hasOp }: { r?: Row<"live_reports">; hasOp: boolean }) {
  if (!r) return <Badge>belum diisi</Badge>;
  const a = anomaliOf(r);
  return (
    <span className="inline-flex flex-wrap gap-1">
      {!r.ada_screenshot && <Badge tone="gray">tanpa bukti</Badge>}
      {a.temuan?.length ? <Badge tone="red">anomali</Badge> : null}
      {r.terlambat && <Badge tone="amber">terlambat</Badge>}
      {hasOp && r.status === "diajukan" && !r.dikonfirmasi_oleh && <Badge tone="amber">belum dikonfirmasi</Badge>}
      {r.sumber && r.sumber !== "input" && <Badge tone="violet">{r.sumber}</Badge>}
      {Object.keys(ocrFieldsOf(r)).length > 0 && <Badge tone="violet">OCR</Badge>}
    </span>
  );
}

export function Evidence({ items }: { items: Row<"report_evidence">[] }) {
  if (!items.length) return <p className="text-sm text-slate-400">Tanpa screenshot.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((e) => (
        <a key={e.id} href={e.file_url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={e.file_url} alt="Screenshot laporan" className="h-28 w-auto rounded border border-slate-200 object-cover" />
        </a>
      ))}
    </div>
  );
}
