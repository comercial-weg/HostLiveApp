import Link from "next/link";
import { CalendarX2, ClipboardList, Inbox, Repeat, UserX, FileClock, NotebookPen, Banknote, CalendarClock, ChevronRight, type LucideIcon } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole } from "@/lib/rbac";
import { isWorkerOnly } from "@/lib/nav";
import { getSettings } from "@/lib/settings";
import { loadLookups, scopeByBrand, sessionLabel } from "@/lib/domain/common";
import { loadQueue, type QueueKind } from "@/lib/domain/queue";
import { sessionPhase, type SessionPhase } from "@/lib/domain/session-status";
import { perluKeputusan, slotKelas } from "@/lib/domain/slot";
import { addDays, fmtDate, fmtDateTime, fmtRange, todayWib } from "@/lib/time";
import { Ikon, IconLabel, PlatformTag } from "@/components/icons";
import { PhaseBadge } from "@/components/phase-badge";
import { AutoRefresh } from "@/components/auto-refresh";
import { Alert, Card, PageHeader, cx, rupiah } from "@/components/ui";

export const dynamic = "force-dynamic";

const KIND_ICON: Record<QueueKind, [LucideIcon, string]> = {
  belum_absen: [UserX, "bg-rose-50 text-rose-600"],
  slot_kosong: [CalendarX2, "bg-rose-50 text-rose-600"],
  laporan: [ClipboardList, "bg-amber-50 text-amber-700"],
  tukar: [Repeat, "bg-amber-50 text-amber-700"],
  izin: [FileClock, "bg-amber-50 text-amber-700"],
  jadwal_approval: [Inbox, "bg-soft text-link"],
  jadwal_draf: [CalendarClock, "bg-soft text-link"],
  catatan: [NotebookPen, "bg-amber-50 text-amber-700"],
  pembayaran: [Banknote, "bg-soft text-link"],
};

/**
 * Beranda per peran (Brief UI/UX bagian 4, 8 & 10). Host/OP: sesi berikutnya.
 * Pengelola: "Perlu tindakan" diurutkan menurut tenggat (yang bernilai nol
 * tidak tampil) + kondisi studio saat ini.
 */
export default async function Home({ searchParams }: { searchParams: Promise<{ ditolak?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const L = await loadLookups();
  const now = new Date();
  const ditolak = sp.ditolak && <Alert tone="red">Anda tidak punya akses ke halaman tersebut.</Alert>;

  if (isWorkerOnly(u)) return <WorkerHome uid={u.id} nama={u.nama} L={L} alert={ditolak} />;

  const [queue, sessions, assignments, logs, settings, notifs, requests, leaves] = await Promise.all([
    loadQueue(u, L, now),
    all("live_sessions"),
    all("session_assignments"),
    all("attendance_logs"),
    getSettings(),
    all("notifications"),
    all("payment_requests"),
    all("leave_requests"),
  ]);
  const today = todayWib();
  const bukaMenit = Number(settings.checkin_buka_menit) || 30;
  const studioView = hasRole(u, "super_admin", "manager", "koordinator", "brand_approval");
  const active = assignments.filter((a) => !["batal", "diganti"].includes(a.status));
  const todays = scopeByBrand(u, sessions).filter((s) => s.tanggal === today && s.status !== "batal").sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
  const hostLogs = (sid: string) => {
    const ids = new Set(active.filter((a) => a.session_id === sid && a.peran !== "op").map((a) => a.id));
    return logs.filter((l) => ids.has(l.assignment_id) && l.aktif && !l.deleted_at);
  };
  const withPhase = todays.map((s) => ({ s, phase: sessionPhase({ session: s, logs: hostLogs(s.id), now, bukaMenit }) }));
  const ORDER: SessionPhase[] = ["live", "belum_hadir", "hadir", "absen_dibuka", "terjadwal"];
  const studioNow = withPhase.filter((x) => ORDER.includes(x.phase) && (x.phase !== "terjadwal" || new Date(x.s.mulai_at).getTime() - now.getTime() < 3 * 3_600_000))
    .sort((a, b) => ORDER.indexOf(a.phase) - ORDER.indexOf(b.phase) || a.s.mulai_at.localeCompare(b.s.mulai_at))
    .slice(0, 5);
  const jam = (s: (typeof todays)[number]) => (new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 3_600_000;
  const kelas = (sid: string, s: (typeof todays)[number]) => {
    const v = active.filter((a) => a.session_id === sid);
    return slotKelas(s, v.filter((a) => a.peran !== "op").length, v.filter((a) => a.peran === "op").length);
  };
  const jamTerisi = todays.filter((s) => !perluKeputusan(kelas(s.id, s))).reduce((t, s) => t + jam(s), 0);
  const jamTotal = todays.reduce((t, s) => t + jam(s), 0);
  const kosong = todays.filter((s) => perluKeputusan(kelas(s.id, s))).length;
  const selesai = withPhase.filter((x) => ["selesai", "menunggu_laporan", "menunggu_verifikasi", "terverifikasi", "laporan_dikembalikan"].includes(x.phase)).length;
  const unread = notifs.filter((n) => n.user_id === u.id && n.kanal === "aplikasi" && n.status !== "dibaca").sort((a, b) => b.created_at.localeCompare(a.created_at));
  const fmt1 = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });

  return (
    <div className="space-y-4">
      {studioView && <AutoRefresh seconds={60} />}
      <PageHeader title="Beranda" desc={fmtDate(today, true)} />
      {ditolak}
      <div className={cx("grid gap-4", studioView && "lg:grid-cols-[minmax(0,1fr)_360px]")}>
        <Card title={<span>Perlu tindakan{queue.length ? <span className="ml-1 text-rose-600">· {queue.length}</span> : null}</span>}>
          {queue.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">Tidak ada yang menunggu tindakan Anda saat ini.</p>
          ) : (
            <ul className="space-y-2">
              {queue.map((q) => {
                const [I, tone] = KIND_ICON[q.kind];
                const ext = q.href.startsWith("http");
                return (
                  <li key={q.key}>
                    <a href={q.href} target={ext ? "_blank" : undefined} rel={ext ? "noreferrer" : undefined} className="flex min-h-[60px] items-center gap-3 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50">
                      <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-full", tone)}><I className="h-5 w-5" aria-hidden /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold lg:text-sm">{q.title}</span>
                        <span className="block truncate text-xs text-slate-500">{q.sub}</span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold text-link">{q.action}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {studioView && (
          <Card title="Studio sekarang">
            {studioNow.length === 0 ? (
              <p className="py-3 text-sm text-slate-500">Tidak ada sesi berjalan atau dalam 3 jam ke depan.</p>
            ) : (
              <ul className="space-y-2">
                {studioNow.map(({ s, phase }) => {
                  const hosts = active.filter((a) => a.session_id === s.id && a.peran !== "op").map((a) => L.userName(a.user_id));
                  const sisa = Math.max(0, Math.round((new Date(s.selesai_at).getTime() - now.getTime()) / 60_000));
                  return (
                    <li key={s.id}>
                      <Link prefetch={false} href={`/jadwal/sesi/${s.id}`} className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50">
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-sm font-semibold">
                            {fmtRange(s.mulai_at, s.selesai_at)} {L.brandName(s.brand_id)} <PlatformTag nama={L.platformName(s.platform_id)} kode={L.platform.get(s.platform_id)?.kode} />
                          </span>
                          <span className="block truncate text-xs text-slate-500">{hosts.join(", ") || "Belum ada orang"}{phase === "live" ? ` · sisa ${sisa} mnt` : ""}</span>
                        </span>
                        {hosts.length ? <PhaseBadge phase={phase} /> : <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-rose-300 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700"><UserX className="h-3 w-3" aria-hidden />Host kosong</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <MiniStat value={`${fmt1(jamTerisi)}/${fmt1(jamTotal)}`} label="Jam terisi" />
              <MiniStat value={kosong} label="Kosong" tone={kosong ? "text-rose-600" : undefined} />
              <MiniStat value={selesai} label="Selesai" />
            </div>
          </Card>
        )}
      </div>

      {hasRole(u, "finance") && <FinanceCard requests={requests} L={L} />}
      {hasRole(u, "hr") && (
        <Card title="Kehadiran dan izin hari ini">
          <div className="grid grid-cols-3 gap-2 text-center">
            <MiniStat value={active.filter((a) => todays.some((s) => s.id === a.session_id) && ["hadir", "terlambat"].includes(a.status)).length} label="Hadir" />
            <MiniStat value={active.filter((a) => todays.some((s) => s.id === a.session_id) && a.status === "terlambat").length} label="Terlambat" />
            <MiniStat value={leaves.filter((l) => l.status === "disetujui" && l.tgl_mulai <= today && today <= (l.tgl_selesai || l.tgl_mulai)).length} label="Izin/libur" />
          </div>
          <Link prefetch={false} href="/absensi" className="mt-3 inline-flex items-center text-sm font-medium text-link">Buka absensi <ChevronRight className="h-4 w-4" aria-hidden /></Link>
        </Card>
      )}

      {unread.length > 0 && (
        <Card title="Notifikasi baru" actions={<Link prefetch={false} href="/notifikasi" className="text-sm text-link">Semua →</Link>}>
          <ul className="divide-y divide-slate-100">
            {unread.slice(0, 5).map((n) => (
              <li key={n.id} className="py-2 text-sm">
                <div className="font-medium">{n.judul}</div>
                <div className="text-slate-600">{n.isi}</div>
                <div className="text-xs text-slate-400">{fmtDateTime(n.created_at)}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function MiniStat({ value, label, tone }: { value: React.ReactNode; label: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-2 py-2">
      <div className={cx("text-xl font-bold tabular-nums", tone ?? "text-slate-900")}>{value}</div>
      <div className="text-xs text-slate-500">{label}</div>
    </div>
  );
}

function FinanceCard({ requests, L }: { requests: Awaited<ReturnType<typeof all<"payment_requests">>>; L: Awaited<ReturnType<typeof loadLookups>> }) {
  const siap = requests.filter((r) => r.status === "disetujui");
  return (
    <Card title={`Siap dibayar${siap.length ? ` · ${siap.length}` : ""}`} actions={<Link prefetch={false} href="/pembayaran" className="text-sm text-link">Pembayaran →</Link>}>
      {siap.length === 0 ? (
        <p className="text-sm text-slate-500">Belum ada pengajuan yang sudah disetujui dan menunggu transfer.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {siap.slice(0, 6).map((r) => (
            <li key={r.id}>
              <Link prefetch={false} href={`/pembayaran/${r.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:underline">
                <span>{r.nomor_dokumen || "Tanpa nomor"} · {L.brandName(r.brand_id)}</span>
                <span className="font-semibold tabular-nums">{rupiah(r.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Beranda sementara Host/OP; diganti layar "Hari Saya" (Brief UI/UX M1). */
async function WorkerHome({ uid, nama, L, alert }: { uid: string; nama: string; L: Awaited<ReturnType<typeof loadLookups>>; alert: React.ReactNode }) {
  const [sessions, assignments, logs, reports, settings] = await Promise.all([all("live_sessions"), all("session_assignments"), all("attendance_logs"), all("live_reports"), getSettings()]);
  const today = todayWib();
  const now = new Date();
  const bukaMenit = Number(settings.checkin_buka_menit) || 30;
  const mine = assignments
    .filter((a) => a.user_id === uid && !["batal", "diganti"].includes(a.status))
    .map((a) => ({ a, s: sessions.find((s) => s.id === a.session_id)! }))
    .filter((x) => x.s && (x.s.tanggal === today || x.s.tanggal === addDays(today, 1)))
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));
  return (
    <div className="space-y-4">
      <PageHeader title={`Halo, ${nama}`} desc={fmtDate(today, true)} />
      {alert}
      <Card title="Sesi hari ini dan besok" actions={<Link prefetch={false} href="/sesi" className="text-sm text-link">Sesi & Absen →</Link>}>
        {mine.length === 0 ? (
          <p className="text-sm text-slate-500">Tidak ada sesi hari ini atau besok.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {mine.map(({ a, s }) => (
              <li key={a.id}>
                <Link prefetch={false} href="/sesi" className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="block font-medium">{sessionLabel(s, L)}</span>
                    <span className="flex items-center gap-2 text-xs text-slate-500"><IconLabel icon={Ikon.studio}>{L.studioName(s.studio_id)}</IconLabel><IconLabel icon={a.peran === "op" ? Ikon.op : Ikon.host}>{a.peran.toUpperCase()}</IconLabel></span>
                  </span>
                  <PhaseBadge phase={sessionPhase({ session: s, logs: logs.filter((l) => l.assignment_id === a.id), report: reports.find((r) => r.session_id === s.id), now, bukaMenit })} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
