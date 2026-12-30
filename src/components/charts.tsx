import Link from "next/link";
import { ReactNode } from "react";

/** Grafik sederhana berbasis SVG/CSS tanpa dependensi. Palet netral dan konsisten. */

export const SERIES_COLORS = ["#4f46e5", "#0891b2", "#d97706", "#db2777", "#16a34a", "#64748b"];

const fmt = (n: number | null | undefined, d = 0) =>
  n === null || n === undefined || !Number.isFinite(n) ? "-" : n.toLocaleString("id-ID", { maximumFractionDigits: d });

export function shortNum(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "-";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + " M";
  if (a >= 1e6) return (n / 1e6).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + " jt";
  if (a >= 1e3) return (n / 1e3).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + " rb";
  return n.toLocaleString("id-ID", { maximumFractionDigits: 1 });
}

/** Perubahan % dibanding periode sebelumnya. */
export function Delta({ value, invert, poin }: { value: number | null; invert?: boolean; poin?: boolean }) {
  if (value === null || !Number.isFinite(value)) return <span className="text-slate-400">Belum ada pembanding</span>;
  const up = value >= 0;
  const good = invert ? !up : up;
  const n = Math.abs(value * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 });
  // Pembanding ditulis dalam kata (Brief UI/UX D4), tidak hanya warna/panah.
  return (
    <span className={value === 0 ? "text-slate-500" : good ? "text-emerald-700" : "text-rose-700"}>
      {value === 0 ? "Sama dengan periode lalu" : `${up ? "▲ Naik" : "▼ Turun"} ${n}${poin ? " poin" : "%"} dari periode lalu`}
    </span>
  );
}

const HARI_PENDEK = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

/** Heatmap hari × jam. value() mengembalikan angka atau null; href() opsional untuk drill-down. */
export function Heatmap({
  days,
  hours,
  value,
  format = (n) => shortNum(n),
  href,
  label,
}: {
  days: number[];
  hours: number[];
  value: (day: number, hour: number) => number | null;
  format?: (n: number) => string;
  href?: (day: number, hour: number) => string;
  label: string;
}) {
  const vals = days.flatMap((d) => hours.map((h) => value(d, h))).filter((v): v is number => v !== null);
  const max = Math.max(1, ...vals);
  if (!hours.length) return <div className="py-6 text-center text-sm text-slate-400">Belum ada data terverifikasi</div>;
  return (
    <div className="overflow-x-auto" role="table" aria-label={label}>
      <table className="text-xs">
        <thead>
          <tr>
            <th />
            {hours.map((h) => (
              <th key={h} className="px-1 pb-1 font-normal text-slate-500">{String(h).padStart(2, "0")}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d}>
              <th className="pr-2 text-right font-normal text-slate-500">{HARI_PENDEK[d]}</th>
              {hours.map((h) => {
                const v = value(d, h);
                const t = v === null ? 0 : v / max;
                const bg = v === null ? "#f1f5f9" : `rgba(79,70,229,${0.08 + t * 0.85})`;
                const color = t > 0.55 ? "#fff" : "#1e293b";
                const cell = (
                  <div className="grid h-9 min-w-12 place-items-center rounded px-1" style={{ background: bg, color }} title={`${HARI_PENDEK[d]} ${String(h).padStart(2, "0")}.00: ${v === null ? "-" : format(v)}`}>
                    {v === null ? "" : format(v)}
                  </div>
                );
                return (
                  <td key={h} className="p-0.5">
                    {v !== null && href ? <Link prefetch={false} href={href(d, h)}>{cell}</Link> : cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Daftar batang horizontal. */
export function BarList({ items, format = (n) => fmt(n) }: { items: { label: ReactNode; value: number; href?: string; sub?: ReactNode }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <div className="py-4 text-center text-sm text-slate-400">Belum ada data</div>;
  return (
    <ul className="space-y-1.5">
      {items.map((i, idx) => {
        const body = (
          <div>
            <div className="flex justify-between gap-2 text-xs">
              <span className="truncate text-slate-700">{i.label}</span>
              <span className="shrink-0 font-medium tabular-nums">{format(i.value)}</span>
            </div>
            <div className="mt-0.5 h-2 rounded bg-slate-100">
              <div className="h-2 rounded bg-primary" style={{ width: `${(i.value / max) * 100}%` }} />
            </div>
            {i.sub && <div className="mt-0.5 text-[11px] text-slate-500">{i.sub}</div>}
          </div>
        );
        return <li key={idx}>{i.href ? <Link prefetch={false} href={i.href} className="block hover:opacity-80">{body}</Link> : body}</li>;
      })}
    </ul>
  );
}

/** Grafik garis multi-seri. */
export function LineChart({ labels, series, height = 180, format = shortNum }: { labels: string[]; series: { name: string; values: number[] }[]; height?: number; format?: (n: number) => string }) {
  const W = 640;
  const H = height;
  const pad = { l: 48, r: 8, t: 8, b: 22 };
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const n = Math.max(1, labels.length - 1);
  const x = (i: number) => pad.l + (i / n) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  if (!series.length) return <div className="py-6 text-center text-sm text-slate-400">Belum ada data terverifikasi</div>;
  const step = Math.ceil(labels.length / 8);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Tren ${series.map((s) => s.name).join(", ")}`}>
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * t)} y2={y(max * t)} stroke="#e2e8f0" />
            <text x={pad.l - 4} y={y(max * t) + 3} fontSize="10" textAnchor="end" fill="#64748b">{format(max * t)}</text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % step === 0 ? (
            <text key={i} x={x(i)} y={H - 6} fontSize="10" textAnchor="middle" fill="#64748b">{l}</text>
          ) : null,
        )}
        {series.map((s, si) => (
          <g key={s.name}>
            <polyline fill="none" stroke={SERIES_COLORS[si % SERIES_COLORS.length]} strokeWidth="2" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
            {s.values.map((v, i) => (
              <circle key={i} cx={x(i)} cy={y(v)} r="2.5" fill={SERIES_COLORS[si % SERIES_COLORS.length]}>
                <title>{`${s.name} ${labels[i]}: ${format(v)}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-600">
        {series.map((s, si) => (
          <span key={s.name} className="inline-flex items-center gap-1">
            <span className="h-2 w-3 rounded" style={{ background: SERIES_COLORS[si % SERIES_COLORS.length] }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Corong: setiap tahap dengan persentase dari tahap sebelumnya. */
export function Funnel({ steps }: { steps: { label: string; value: number }[] }) {
  const max = Math.max(1, steps[0]?.value ?? 1);
  return (
    <div className="space-y-2">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].value : null;
        return (
          <div key={s.label}>
            <div className="flex justify-between text-xs">
              <span className="text-slate-700">{s.label}</span>
              <span className="tabular-nums">
                <b>{fmt(s.value)}</b>
                {prev ? <span className="ml-1 text-slate-500">({((s.value / prev) * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%)</span> : null}
              </span>
            </div>
            <div className="mt-0.5 h-3 rounded bg-slate-100">
              <div className="h-3 rounded" style={{ width: `${Math.max(1, (s.value / max) * 100)}%`, background: SERIES_COLORS[0], opacity: 1 - i * 0.15 }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Batang bertumpuk dua nilai (misalnya GMV iklan vs organik). */
export function StackBar({ parts }: { parts: { label: string; value: number }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div>
      <div className="flex h-4 overflow-hidden rounded bg-slate-100">
        {parts.map((p, i) => (
          <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: SERIES_COLORS[i % SERIES_COLORS.length] }} title={`${p.label}: ${shortNum(p.value)}`} />
        ))}
      </div>
      <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-600">
        {parts.map((p, i) => (
          <span key={p.label} className="inline-flex items-center gap-1">
            <span className="h-2 w-3 rounded" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />
            {p.label}: {shortNum(p.value)} ({((p.value / total) * 100).toLocaleString("id-ID", { maximumFractionDigits: 0 })}%)
          </span>
        ))}
      </div>
    </div>
  );
}

/** Sebar sederhana (misalnya penonton vs konversi per slot). */
export function Scatter({ points, xLabel, yLabel, height = 200 }: { points: { x: number; y: number; label: string }[]; xLabel: string; yLabel: string; height?: number }) {
  const W = 640;
  const H = height;
  const pad = { l: 48, r: 8, t: 8, b: 28 };
  if (!points.length) return <div className="py-6 text-center text-sm text-slate-400">Belum ada data terverifikasi</div>;
  const maxX = Math.max(1e-9, ...points.map((p) => p.x));
  const maxY = Math.max(1e-9, ...points.map((p) => p.y));
  const x = (v: number) => pad.l + (v / maxX) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / maxY) * (H - pad.t - pad.b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${yLabel} terhadap ${xLabel}`}>
      <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="#cbd5e1" />
      <line x1={pad.l} x2={pad.l} y1={pad.t} y2={H - pad.b} stroke="#cbd5e1" />
      <text x={(W + pad.l) / 2} y={H - 6} fontSize="10" textAnchor="middle" fill="#64748b">{xLabel} →</text>
      <text x={10} y={pad.t + 10} fontSize="10" fill="#64748b">↑ {yLabel}</text>
      {points.map((p, i) => (
        <circle key={i} cx={x(p.x)} cy={y(p.y)} r="5" fill={SERIES_COLORS[0]} fillOpacity="0.6">
          <title>{p.label}</title>
        </circle>
      ))}
    </svg>
  );
}
