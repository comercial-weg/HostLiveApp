import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { loadLookups, sessionLabel } from "@/lib/domain/common";
import { isActiveAssignment } from "@/lib/domain/schedule";
import { addDays, fmtDate, fmtRange, fmtTime, todayWib } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, StatusBadge, btn } from "@/components/ui";
import { CheckButton } from "./check-button";

export const dynamic = "force-dynamic";

export default async function SesiPage() {
  const u = await requireUser("absensi", "I");
  const [L, sessions, assignments, logs, reports, checklists, st, weeks] = await Promise.all([
    loadLookups(),
    all("live_sessions"),
    all("session_assignments"),
    all("attendance_logs"),
    all("live_reports"),
    all("prelive_checklists"),
    getSettings(),
    all("schedule_weeks"),
  ]);
  // Hanya jadwal yang sudah terbit yang dipakai untuk absen.
  const published = new Set(weeks.filter((w) => w.status === "terbit").map((w) => w.id));
  const today = todayWib();
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const now = Date.now();
  const mine = assignments
    .filter((a) => a.user_id === u.id && isActiveAssignment(a))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .filter(({ s }) => s && published.has(s.week_id) && s.status !== "batal" && s.tanggal >= addDays(today, -1) && s.tanggal <= addDays(today, 2))
    .filter(({ s, a }) => {
      // Sesi kemarin hanya tampil jika masih perlu check-out.
      if (s.tanggal >= today) return true;
      const hasPulang = logs.some((l) => l.assignment_id === a.id && l.aktif && l.jenis === "pulang");
      return !hasPulang && new Date(s.selesai_at).getTime() + Number(st.auto_tutup_checkout_menit) * 60_000 > now;
    })
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Sesi & Absen" desc={`${fmtDate(today, true)} · waktu server WIB`} />
      {!mine.length && <Alert tone="blue">Tidak ada sesi hari ini atau dua hari ke depan. Lihat <Link prefetch={false} className="underline" href="/saya/jadwal">jadwal saya</Link>.</Alert>}
      <div className="space-y-3">
        {mine.map(({ a, s }) => {
          const myLogs = logs.filter((l) => l.assignment_id === a.id && l.aktif);
          const masuk = myLogs.find((l) => l.jenis === "masuk");
          const pulang = myLogs.find((l) => l.jenis === "pulang");
          const report = reports.find((r) => r.session_id === s.id);
          const checklist = checklists.find((c) => c.session_id === s.id && c.jenis !== "serah_terima");
          const start = new Date(s.mulai_at).getTime();
          const end = new Date(s.selesai_at).getTime();
          const canIn = !masuk && now >= start - Number(st.checkin_buka_menit) * 60_000 && now <= end;
          const reportOk = !!report && (["diajukan", "diverifikasi"].includes(report.status) || ((s.butuh_op ?? 0) > 0 && report.status === "draf"));
          const canOut = !!masuk && !pulang && now <= end + Number(st.auto_tutup_checkout_menit) * 60_000;
          const studio = L.studio.get(s.studio_id);
          const sameDay = sessions.filter((x) => x.tanggal === s.tanggal && x.brand_id === s.brand_id && x.platform_id === s.platform_id && x.status !== "batal").sort((x, y) => x.mulai_at.localeCompare(y.mulai_at));
          const nomor = sameDay.findIndex((x) => x.id === s.id) + 1;
          const info = {
            nama: L.userName(u.id),
            peran: a.peran.toUpperCase(),
            sesi: `${L.brandName(s.brand_id)} · ${L.platformName(s.platform_id)} · Sesi ${nomor} ${fmtRange(s.mulai_at, s.selesai_at)}`,
            studio: studio ? studio.nama : "-",
            koordinat: studio?.lat != null && studio?.lng != null ? `${studio.lat}, ${studio.lng}` : "",
          };
          return (
            <Card key={a.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-500">{fmtDate(s.tanggal, true)}</div>
                  <div className="text-lg font-semibold">{fmtRange(s.mulai_at, s.selesai_at)}</div>
                  <div className="text-sm text-slate-700">{L.brandName(s.brand_id)} · {L.platformName(s.platform_id)} · Sesi {nomor}</div>
                  <div className="text-xs text-slate-500">{L.studioName(s.studio_id)} · {a.peran.toUpperCase()}</div>
                </div>
                <StatusBadge status={a.status} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-slate-50 p-2">Masuk: {masuk ? <><b>{fmtTime(masuk.waktu_server)}</b> <StatusBadge status={masuk.status} /></> : "-"}</div>
                <div className="rounded-lg bg-slate-50 p-2">Pulang: {pulang ? <><b>{fmtTime(pulang.waktu_server)}</b> <StatusBadge status={pulang.status} /></> : "-"}</div>
              </div>
              <div className="mt-3 grid gap-2">
                {!masuk && (
                  canIn ? <CheckButton assignmentId={a.id} jenis="masuk" info={info} /> :
                    <div className="rounded-lg bg-slate-100 px-3 py-3 text-center text-sm text-slate-500">Check-in dibuka {st.checkin_buka_menit} menit sebelum sesi</div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Link prefetch={false} href={`/sesi/${s.id}/checklist`} className={btn.secondary + " py-3"}>
                    ✅ Checklist {checklist ? <Badge tone={checklist.status === "lengkap" ? "green" : "amber"}>{checklist.status.replace(/_/g, " ")}</Badge> : null}
                  </Link>
                  <Link prefetch={false} href={`/sesi/${s.id}/laporan`} className={btn.secondary + " py-3"}>
                    📊 Laporan {report ? <StatusBadge status={report.status} /> : null}
                  </Link>
                </div>
                {canOut && (
                  reportOk ? <CheckButton assignmentId={a.id} jenis="pulang" info={info} /> :
                    <Alert>Isi dan ajukan <Link prefetch={false} className="underline" href={`/sesi/${s.id}/laporan`}>laporan tracker</Link> dulu, lalu check-out.</Alert>
                )}
              </div>
              <div className="mt-2 text-[11px] text-slate-400">{sessionLabel(s, L)}</div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
