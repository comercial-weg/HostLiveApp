import Link from "next/link";
import { ClipboardCheck, ClipboardList, Radio, Users } from "lucide-react";
import type { MySession } from "@/lib/domain/my-sessions";
import type { Lookups } from "@/lib/domain/common";
import { primaryAction, minutesUntil } from "@/lib/domain/session-status";
import { fmtRange } from "@/lib/time";
import { CheckButton } from "@/app/(app)/sesi/check-button";
import { PhaseBadge } from "./phase-badge";
import { PlatformTag } from "./icons";
import { btn, cx } from "./ui";

/** Nama pasangan tugas sebagai tautan ke detail orang (revisi poin 13–14). */
export function Partners({ m }: { m: MySession }) {
  const ops = m.partners.filter((p) => p.peran === "op");
  const hosts = m.partners.filter((p) => p.peran !== "op");
  const row = (label: string, list: typeof ops) =>
    list.length ? (
      <span key={label}>
        {label}:{" "}
        {list.map((p, i) => (
          <span key={p.id}>{i > 0 && ", "}<Link prefetch={false} href={`/orang/${p.id}`} className="font-medium text-link hover:underline">{p.nama}</Link></span>
        ))}
      </span>
    ) : null;
  const parts = m.a.peran === "op" ? [row("Host", hosts)] : [row("OP", ops), row("Bersama", hosts)];
  const shown = parts.filter(Boolean);
  if (!shown.length) return <span className="text-slate-500">{m.a.peran === "op" ? "Host belum ada" : "Tanpa OP"}</span>;
  return <span className="flex flex-wrap gap-x-3">{shown}</span>;
}

/**
 * Kartu sesi berikutnya (Brief UI/UX M1): jam, brand, platform, studio,
 * pasangan, dan satu tombol utama yang teksnya mengikuti tahap sesi.
 */
export function NextSessionCard({ m, L, bukaMenit, toleransi, now = new Date() }: { m: MySession; L: Lookups; bukaMenit: number; toleransi: number; now?: Date }) {
  const peran = m.a.peran === "op" ? "op" : "host";
  const act = primaryAction(m.phase, peran, { mulai_at: m.s.mulai_at, bukaMenit, now });
  const mins = minutesUntil(m.s.mulai_at, now);
  const sisa = minutesUntil(m.s.selesai_at, now);
  const running = m.phase === "live" || m.phase === "hadir";
  const liveHref = `/sesi/live/${m.a.id}`;
  let main: React.ReactNode = null;
  if (running) {
    main = <Link prefetch={false} href={liveHref} className={btn.big}><Radio className="h-5 w-5" aria-hidden /> Buka layar live</Link>;
  } else if (act?.kind === "masuk") {
    main = act.enabled && m.canIn
      ? <CheckButton assignmentId={m.a.id} jenis="masuk" info={m.info} label={act.label} className={btn.big} />
      : <button type="button" disabled className={btn.big}>{act.label}</button>;
  } else if (act?.kind === "checklist") {
    main = <Link prefetch={false} href={`/sesi/${m.s.id}/checklist`} className={btn.big}><ClipboardCheck className="h-5 w-5" aria-hidden /> {act.label}</Link>;
  } else if (act?.kind === "laporan") {
    main = <Link prefetch={false} href={`/sesi/${m.s.id}/laporan`} className={btn.big}><ClipboardList className="h-5 w-5" aria-hidden /> {act.label}</Link>;
  } else if (m.canOut) {
    main = m.reportOk
      ? <CheckButton assignmentId={m.a.id} jenis="pulang" info={m.info} className={cx(btn.big, "bg-rose-600 text-white")} selesaiAt={m.s.selesai_at} toleransiMenit={toleransi} />
      : <Link prefetch={false} href={`/sesi/${m.s.id}/laporan`} className={btn.big}>Isi laporan lalu absen pulang</Link>;
  }
  const big = running ? Math.max(0, sisa) : Math.max(0, mins);
  const unit = running ? "menit tersisa" : mins >= 60 ? "jam lagi" : "menit lagi";
  const bigText = !running && mins >= 60 ? (mins / 60).toLocaleString("id-ID", { maximumFractionDigits: 1 }) : String(big);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{running ? "Sesi berjalan" : "Sesi berikutnya"}</span>
        <PhaseBadge phase={m.phase} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-lg font-bold">
        {fmtRange(m.s.mulai_at, m.s.selesai_at)} · {L.brandName(m.s.brand_id)} <PlatformTag nama={L.platformName(m.s.platform_id)} kode={L.platform.get(m.s.platform_id)?.kode} />
      </div>
      <div className="mt-3 flex items-center gap-4">
        <div className="grid h-24 w-24 shrink-0 place-items-center rounded-full border-[6px] border-soft-strong bg-soft text-center">
          <div>
            <div className="text-2xl font-bold tabular-nums text-accent-text">{bigText}</div>
            <div className="text-[11px] leading-tight text-slate-500">{unit}</div>
          </div>
        </div>
        <div className="min-w-0 space-y-1 text-sm">
          <div className="font-medium">{L.studioName(m.s.studio_id)}</div>
          <div className="text-slate-600">Peran: {m.a.peran.toUpperCase()}</div>
          <div className="flex items-start gap-1 text-slate-600"><Users className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><Partners m={m} /></div>
        </div>
      </div>
      {main && <div className="mt-4">{main}</div>}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Link prefetch={false} href={`/sesi/${m.s.id}/checklist`} className={btn.secondary}><ClipboardCheck className="h-4 w-4" aria-hidden /> Checklist</Link>
        <Link prefetch={false} href={`/sesi/${m.s.id}/laporan`} className={btn.secondary}><ClipboardList className="h-4 w-4" aria-hidden /> Laporan</Link>
      </div>
    </section>
  );
}
