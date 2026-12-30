import Link from "next/link";
import { ReactNode } from "react";
import { TableCards } from "./table-cards";
import { CircleCheck, CircleX, Clock, Pencil, Radio, TriangleAlert, type LucideIcon } from "lucide-react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function PageHeader({ title, desc, actions }: { title: string; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[22px] font-bold leading-tight text-slate-900 lg:text-2xl">{title}</h1>
        {desc && <p className="mt-1 text-sm text-slate-500">{desc}</p>}
      </div>
      {/* HP: tombol header satu baris yang bisa digeser, tidak mendorong konten utama ke bawah. */}
      {actions && <div className="-mx-4 flex w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:w-auto sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>*]:shrink-0">{actions}</div>}
    </div>
  );
}

export function Card({ title, children, className, actions, id }: { title?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode; id?: string }) {
  return (
    <section id={id} className={cx("min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:rounded-xl", className)}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="min-w-0 text-base font-semibold text-slate-800">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const TONES = {
  gray: "bg-slate-100 text-slate-700",
  green: "bg-emerald-100 text-emerald-800",
  red: "bg-rose-100 text-rose-800",
  amber: "bg-amber-100 text-amber-800",
  blue: "bg-sky-100 text-sky-800",
  violet: "bg-violet-100 text-violet-800",
};
export type Tone = keyof typeof TONES;

/** Status selalu ikon + teks, tidak hanya warna (Brief UI/UX bagian 5 & 14). */
const TONE_ICON: Partial<Record<Tone, LucideIcon>> = { green: CircleCheck, red: CircleX, amber: TriangleAlert, blue: Clock, violet: Radio, gray: Pencil };

export function Badge({ children, tone = "gray", icon, wrap }: { children: ReactNode; tone?: Tone; icon?: boolean; wrap?: boolean }) {
  const I = icon ? TONE_ICON[tone] : undefined;
  return (
    <span className={cx("inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", wrap ? "whitespace-normal" : "whitespace-nowrap", TONES[tone])}>
      {I && <I className="h-3 w-3 shrink-0" aria-hidden />}
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  aktif: "green", terbit: "green", disetujui: "green", diverifikasi: "green", valid: "green", hadir: "green",
  dibayar: "green", lengkap: "green", selesai: "green", terkirim: "green", ditutup: "gray", tepat_waktu: "green",
  draf: "gray", belum_diisi: "gray", terbuka: "gray", antri: "gray", dijadwalkan: "blue", terjadwal: "blue",
  menunggu_approval: "amber", diajukan: "amber", menunggu_konfirmasi: "amber", direview: "amber", dihitung: "blue",
  revisi: "amber", dikembalikan: "amber", terlambat: "amber", pulang_awal: "amber", luar_lokasi: "amber",
  otomatis_tutup: "amber", ada_kendala: "amber", berjalan: "violet", dikonfirmasi: "blue", disetujui_sebagian: "amber",
  ditolak: "red", tidak_hadir: "red", batal: "red", kosong: "red", gagal: "red", nonaktif: "red", keluar: "red",
  dibatalkan: "gray", onboarding: "blue", diganti: "gray", manual: "violet",
};

export function StatusBadge({ status }: { status: string }) {
  if (!status) return <Badge>-</Badge>;
  return <Badge tone={STATUS_TONE[status] ?? "gray"} icon>{status.replace(/_/g, " ")}</Badge>;
}

export function Table({ head, children, empty, scroll }: { head: ReactNode[]; children: ReactNode; empty?: boolean; /** Tetap tabel geser di HP (bukan kartu). */ scroll?: boolean }) {
  if (empty) return <p className="py-4 text-center text-sm text-slate-400">Belum ada data</p>;
  const table = (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
            {head.map((h, i) => (
              <th key={i} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {children}
          {empty && (
            <tr>
              <td colSpan={head.length} className="px-3 py-6 text-center text-slate-400">Belum ada data</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
  return scroll ? table : <TableCards>{table}</TableCards>;
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cx("px-3 py-2 align-top", className)}>{children}</td>;
}

// Area sentuh minimum 44 px di HP, 32 px di laptop; tombol utama besar 52/40 px (Brief UI/UX bagian 5).
export const btn = {
  primary: "inline-flex min-h-11 items-center justify-center gap-1 rounded-xl bg-primary px-3 py-2 text-sm font-medium text-on-primary transition hover:brightness-95 disabled:opacity-50 lg:min-h-9 lg:rounded-lg",
  big: "inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-base font-semibold text-on-primary transition hover:brightness-95 disabled:opacity-50 lg:min-h-10 lg:rounded-lg lg:text-sm",
  secondary: "inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 lg:min-h-9 lg:rounded-lg",
  danger: "inline-flex min-h-11 items-center justify-center gap-1 rounded-xl bg-rose-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-rose-700 disabled:opacity-50 lg:min-h-9 lg:rounded-lg",
  ghost: "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-sm font-medium text-link hover:bg-soft",
  small: "inline-flex min-h-10 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 lg:min-h-0 lg:rounded-md lg:px-2 lg:text-xs",
};

/**
 * Baris pilihan (brand, platform, tab) yang ramah HP: area sentuh 40 px,
 * satu baris yang bisa digeser di HP, membungkus di layar lebar.
 */
export const chipRow = "-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0 [&>*]:shrink-0";
export const chip = (on: boolean) =>
  cx(
    "inline-flex min-h-10 items-center whitespace-nowrap rounded-full px-4 text-sm font-medium transition lg:min-h-8 lg:px-3",
    on ? "bg-primary text-on-primary" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50",
  );

export const input =
  "block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base shadow-sm focus:border-link/40 focus:outline-none focus:ring-1 focus:ring-link sm:text-sm lg:min-h-9 lg:rounded-lg";

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

export function LinkBtn({ href, children, kind = "secondary" }: { href: string; children: ReactNode; kind?: keyof typeof btn }) {
  return (
    <Link prefetch={false} href={href} className={btn[kind]}>
      {children}
    </Link>
  );
}

export function Stat({ label, value, sub, href, icon }: { label: string; value: ReactNode; sub?: ReactNode; href?: string; icon?: ReactNode }) {
  const body = (
    <div className="h-full min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:rounded-xl">
      <div className="flex items-center gap-1.5 text-xs text-slate-500">{icon}{label}</div>
      <div className="mt-1 break-words text-xl font-semibold tabular-nums text-slate-900 sm:text-2xl">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
  return href ? <Link prefetch={false} href={href} className="block min-w-0 hover:opacity-90">{body}</Link> : body;
}

export function Alert({ children, tone = "amber" }: { children: ReactNode; tone?: "amber" | "red" | "green" | "blue" }) {
  const c = {
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    red: "border-rose-200 bg-rose-50 text-rose-900",
    green: "border-emerald-200 bg-emerald-50 text-emerald-900",
    blue: "border-sky-200 bg-sky-50 text-sky-900",
  }[tone];
  return <div className={cx("rounded-lg border px-3 py-2 text-sm", c)}>{children}</div>;
}

export function rupiah(n: number | null | undefined) {
  return "Rp" + Math.round(n ?? 0).toLocaleString("id-ID");
}

export function num(n: number | null | undefined, digits = 0) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "-";
  return n.toLocaleString("id-ID", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function pct(n: number | null | undefined, digits = 1) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "-";
  return (n * 100).toLocaleString("id-ID", { maximumFractionDigits: digits }) + "%";
}
