import Link from "next/link";
import { ArrowLeft, ClipboardCheck, ClipboardList, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { findOrThrow } from "@/lib/db";
import { loadMySessions } from "@/lib/domain/my-sessions";
import { addDays, fmtRange, fmtTime } from "@/lib/time";
import { CheckButton } from "../../check-button";
import { LiveBadge, PlatformTag } from "@/components/icons";
import { PhaseBadge } from "@/components/phase-badge";
import { Partners } from "@/components/my-session-card";
import { Alert, btn, cx } from "@/components/ui";
import { LiveRing } from "./ring";

export const dynamic = "force-dynamic";

/** Layar sedang live (Brief UI/UX M3): gelap, cincin besar terbaca dari jauh. */
export default async function LiveScreen({ params }: { params: Promise<{ aid: string }> }) {
  const { aid } = await params;
  const u = await requireUser("absensi", "I");
  const a = await findOrThrow("session_assignments", aid);
  if (a.user_id !== u.id) return <Alert tone="red">Layar live hanya untuk sesi milik Anda.</Alert>;
  const s = await findOrThrow("live_sessions", a.session_id);
  const now = new Date();
  const { list, L, settings } = await loadMySessions(u.id, { from: addDays(s.tanggal, -1), to: addDays(s.tanggal, 1), publishedOnly: false, now });
  const m = list.find((x) => x.a.id === aid);
  if (!m) return <Alert tone="red">Sesi tidak ditemukan atau sudah dibatalkan.</Alert>;
  const next = list.find((x) => x.s.mulai_at >= m.s.selesai_at && x.a.id !== aid);
  const toleransi = Number(settings.toleransi_pulang_awal_menit) || 10;
  return (
    <div className="-mx-4 -mt-5 min-h-[calc(100dvh-8rem)] bg-live-bg px-4 py-4 text-white md:mx-auto md:mt-0 md:max-w-lg md:rounded-2xl">
      <div className="flex items-center justify-between">
        <Link prefetch={false} href="/" className="inline-flex min-h-11 items-center gap-1 text-sm opacity-80 hover:opacity-100"><ArrowLeft className="h-4 w-4" aria-hidden /> Hari Saya</Link>
        {m.phase === "live" ? <LiveBadge /> : <PhaseBadge phase={m.phase} />}
      </div>
      <div className="mt-2 text-center">
        <div className="text-xs font-semibold uppercase tracking-widest opacity-70">{m.phase === "live" ? "Sedang live" : "Sesi"}</div>
        <div className="mt-1 flex items-center justify-center gap-2 text-lg font-semibold">{L.brandName(s.brand_id)} · {L.platformName(s.platform_id)} <PlatformTag nama={L.platformName(s.platform_id)} kode={L.platform.get(s.platform_id)?.kode} /></div>
      </div>
      <div className="my-4"><LiveRing mulai={s.mulai_at} selesai={s.selesai_at} serverNow={now.toISOString()} /></div>
      <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-white/10 p-3 text-sm">
        <dt className="opacity-70">Jam</dt><dd className="text-right font-medium">{fmtRange(s.mulai_at, s.selesai_at)}</dd>
        <dt className="opacity-70">Absen masuk</dt><dd className="text-right font-medium">{m.masuk ? fmtTime(m.masuk.waktu_server) : "Belum"}</dd>
        <dt className="opacity-70">Studio</dt><dd className="text-right font-medium">{L.studioName(s.studio_id)}</dd>
        <dt className="opacity-70">Pasangan</dt><dd className="text-right [&_a]:text-white [&_a]:underline"><Partners m={m} /></dd>
        <dt className="opacity-70">Berikutnya</dt><dd className="text-right font-medium">{next ? `${fmtTime(next.s.mulai_at)} ${L.brandName(next.s.brand_id)}` : "-"}</dd>
      </dl>
      <div className="mt-4 space-y-2">
        {!m.masuk && m.canIn && <CheckButton assignmentId={aid} jenis="masuk" info={m.info} className={btn.big} />}
        {m.canOut && (m.reportOk
          ? <CheckButton assignmentId={aid} jenis="pulang" info={m.info} className={cx(btn.big, "bg-rose-600 text-white")} selesaiAt={s.selesai_at} toleransiMenit={toleransi} />
          : <Link prefetch={false} href={`/sesi/${s.id}/laporan`} className={cx(btn.big, "bg-white text-slate-900")}><ClipboardList className="h-5 w-5" aria-hidden /> Isi laporan, lalu absen pulang</Link>)}
        {m.pulang && <div className="rounded-xl bg-white/10 px-3 py-3 text-center text-sm">Absen pulang tercatat {fmtTime(m.pulang.waktu_server)}</div>}
        <div className="grid grid-cols-3 gap-2">
          <Link prefetch={false} href={`/sesi/${s.id}/checklist#kendala`} className="inline-flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl bg-white/10 text-xs hover:bg-white/20"><TriangleAlert className="h-5 w-5" aria-hidden />Kendala</Link>
          <Link prefetch={false} href={`/sesi/${s.id}/checklist#serah-terima`} className="inline-flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl bg-white/10 text-xs hover:bg-white/20"><ClipboardCheck className="h-5 w-5" aria-hidden />Serah terima</Link>
          <Link prefetch={false} href={`/sesi/${s.id}/laporan`} className="inline-flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl bg-white/10 text-xs hover:bg-white/20"><ClipboardList className="h-5 w-5" aria-hidden />Laporan</Link>
        </div>
      </div>
    </div>
  );
}
