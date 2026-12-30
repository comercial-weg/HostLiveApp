import Link from "next/link";
import { ClipboardCheck, ClipboardList, Radio } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { loadMySessions } from "@/lib/domain/my-sessions";
import { addDays, fmtDate, fmtRange, fmtTime, todayWib } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, StatusBadge, btn, cx } from "@/components/ui";
import { PhaseBadge } from "@/components/phase-badge";
import { PlatformTag } from "@/components/icons";
import { Partners } from "@/components/my-session-card";
import { CheckButton } from "./check-button";

export const dynamic = "force-dynamic";

export default async function SesiPage() {
  const u = await requireUser("absensi", "I");
  const today = todayWib();
  const now = new Date();
  const { list, L, settings, bukaMenit, tutup } = await loadMySessions(u.id, { from: addDays(today, -1), to: addDays(today, 2), now });
  const toleransi = Number(settings.toleransi_pulang_awal_menit) || 10;
  // Sesi kemarin hanya tampil jika masih perlu absen pulang.
  const mine = list.filter((m) => m.s.tanggal >= today || (!m.pulang && new Date(m.s.selesai_at).getTime() + tutup * 60_000 > now.getTime()));

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Sesi & Absen" desc={`${fmtDate(today, true)} · waktu server WIB`} />
      {!mine.length && <Alert tone="blue">Tidak ada sesi hari ini atau dua hari ke depan. <Link prefetch={false} className={cx(btn.small, "mt-2")} href="/saya/jadwal">Lihat jadwal saya</Link></Alert>}
      <div className="space-y-3">
        {mine.map((m) => {
          const { a, s } = m;
          const running = m.phase === "live" || m.phase === "hadir";
          return (
            <Card key={a.id}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-slate-500">{fmtDate(s.tanggal, true)}</div>
                  <div className="text-lg font-semibold">{fmtRange(s.mulai_at, s.selesai_at)}</div>
                  <div className="flex items-center gap-1.5 text-sm text-slate-700">{L.brandName(s.brand_id)} <PlatformTag nama={L.platformName(s.platform_id)} kode={L.platform.get(s.platform_id)?.kode} /> · Sesi {m.nomor}</div>
                  <div className="text-xs text-slate-500">{L.studioName(s.studio_id)} · {a.peran.toUpperCase()}</div>
                  <div className="mt-1 text-xs"><Partners m={m} /></div>
                </div>
                <PhaseBadge phase={m.phase} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-slate-50 p-2">Masuk: {m.masuk ? <><b>{fmtTime(m.masuk.waktu_server)}</b> <StatusBadge status={m.masuk.status} /></> : "-"}</div>
                <div className="rounded-lg bg-slate-50 p-2">Pulang: {m.pulang ? <><b>{fmtTime(m.pulang.waktu_server)}</b> <StatusBadge status={m.pulang.status} /></> : "-"}</div>
              </div>
              <div className="mt-3 grid gap-2">
                {!m.masuk && (m.canIn
                  ? <CheckButton assignmentId={a.id} jenis="masuk" info={m.info} className={btn.big} />
                  : <div className="rounded-xl bg-slate-100 px-3 py-3 text-center text-sm text-slate-500">Absen masuk dibuka {bukaMenit} menit sebelum sesi</div>)}
                {running && <Link prefetch={false} href={`/sesi/live/${a.id}`} className={btn.big}><Radio className="h-5 w-5" aria-hidden /> Buka layar live</Link>}
                <div className="grid grid-cols-2 gap-2">
                  <Link prefetch={false} href={`/sesi/${s.id}/checklist`} className={btn.secondary}>
                    <ClipboardCheck className="h-4 w-4" aria-hidden /> Checklist {m.checklist ? <Badge tone={m.checklist.status === "lengkap" ? "green" : "amber"}>{m.checklist.status.replace(/_/g, " ")}</Badge> : null}
                  </Link>
                  <Link prefetch={false} href={`/sesi/${s.id}/laporan`} className={btn.secondary}>
                    <ClipboardList className="h-4 w-4" aria-hidden /> Laporan {m.report ? <StatusBadge status={m.report.status} /> : null}
                  </Link>
                </div>
                {m.canOut && (m.reportOk
                  ? <CheckButton assignmentId={a.id} jenis="pulang" info={m.info} className={btn.big + " bg-rose-600 text-white"} selesaiAt={s.selesai_at} toleransiMenit={toleransi} />
                  : <Alert>Isi dan ajukan <Link prefetch={false} className="underline" href={`/sesi/${s.id}/laporan`}>laporan sesi</Link> dulu, lalu absen pulang.</Alert>)}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
