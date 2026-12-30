import Link from "next/link";
import { CalendarX2, ClipboardList, Inbox, Repeat, UserX, FileClock, NotebookPen, Banknote, CalendarClock, ChevronRight, type LucideIcon } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole } from "@/lib/rbac";
import { isWorkerOnly } from "@/lib/nav";
import { getSettings } from "@/lib/settings";
import { loadLookups, scopeByBrand } from "@/lib/domain/common";
import { loadQueue, type QueueKind } from "@/lib/domain/queue";
import { sessionPhase, type SessionPhase } from "@/lib/domain/session-status";
import { perluKeputusan, slotKelas } from "@/lib/domain/slot";
import { addDays, fmtDate, fmtDateTime, fmtRange, fmtTime, todayWib } from "@/lib/time";
import { PlatformTag } from "@/components/icons";
import { PhaseBadge } from "@/components/phase-badge";
import { NextSessionCard } from "@/components/my-session-card";
import { currentOrNext, loadMySessions, type MySession } from "@/lib/domain/my-sessions";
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
  const ditolak = sp.ditolak && <Alert tone="red">Anda tidak punya akses ke halaman tersebut.</Alert>;
  if (isWorkerOnly(u)) return <WorkerHome uid={u.id} nama={u.nama} alert={ditolak} />;
  const L = await loadLookups();
  const now = new Date();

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
        <Card title="Notifikasi baru" actions={<Link prefetch={false} href="/notifikasi" className="inline-flex min-h-10 items-center px-1 text-sm text-link lg:min-h-0">Semua →</Link>}>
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

/** Hari Saya (Brief UI/UX M1): kartu sesi berikutnya di atas, lalu urutan sesi hari ini dan besok. */
async function WorkerHome({ uid, nama, alert }: { uid: string; nama: string; alert: React.ReactNode }) {
  const now = new Date();
  const today = todayWib();
  const monday = addDays(today, -((new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7));
  const { list, L, settings, bukaMenit } = await loadMySessions(uid, { from: addDays(today, -1), to: addDays(monday, 6) > addDays(today, 1) ? addDays(monday, 6) : addDays(today, 1), now });
  const toleransi = Number(settings.toleransi_pulang_awal_menit) || 10;
  const next = currentOrNext(list, now);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const todays = list.filter((m) => m.s.tanggal === today);
  const besok = list.filter((m) => m.s.tanggal === addDays(today, 1));
  const perluKonfirmasi = list.filter((m) => m.a.status === "dijadwalkan" && m.s.tanggal >= today).length;
  const bagian = (iso: string) => {
    const h = Number(fmtTime(iso).slice(0, 2));
    return h < 11 ? "Pagi" : h < 15 ? "Siang" : h < 18 ? "Sore" : "Malam";
  };
  const DOW = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <AutoRefresh seconds={60} />
      <div>
        <div className="text-sm text-slate-500">{fmtDate(today, true)}</div>
        <h1 className="text-[22px] font-bold lg:text-2xl">Halo, {nama.split(" ")[0]}</h1>
      </div>
      {alert}
      <nav aria-label="Minggu ini" className="grid grid-cols-7 gap-1">
        {days.map((d, i) => {
          const n = list.filter((m) => m.s.tanggal === d).length;
          const isToday = d === today;
          return (
            <Link key={d} prefetch={false} href="/saya/jadwal" className={cx("flex flex-col items-center rounded-xl py-2 text-xs", isToday ? "bg-primary text-on-primary" : "bg-white text-slate-600 ring-1 ring-slate-200")}>
              <span>{DOW[i]}</span>
              <span className="text-base font-bold">{Number(d.slice(8))}</span>
              <span className={cx("mt-0.5 h-1.5 w-1.5 rounded-full", n ? (isToday ? "bg-on-primary" : "bg-link") : "bg-transparent")} aria-hidden />
              <span className="sr-only">{n} sesi</span>
            </Link>
          );
        })}
      </nav>
      {perluKonfirmasi > 0 && (
        <Link prefetch={false} href="/saya/jadwal" className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 text-sm font-medium text-amber-900 hover:bg-amber-100">
          <span>{perluKonfirmasi} jadwal perlu Anda konfirmasi</span><span aria-hidden>→</span>
        </Link>
      )}
      {next ? (
        <NextSessionCard m={next} L={L} bukaMenit={bukaMenit} toleransi={toleransi} now={now} />
      ) : (
        <Card><p className="py-4 text-center text-sm text-slate-500">Tidak ada sesi terjadwal dalam waktu dekat. <Link prefetch={false} href="/saya/jadwal" className="text-link underline">Lihat jadwal</Link></p></Card>
      )}
      <Timeline title="Hari ini" items={todays.filter((m) => m !== next)} L={L} bagian={bagian} empty={next && next.s.tanggal === today ? "Tidak ada sesi lain hari ini." : "Tidak ada sesi hari ini."} />
      {besok.length > 0 && <Timeline title="Besok" items={besok.filter((m) => m !== next)} L={L} bagian={bagian} />}
    </div>
  );
}

function Timeline({ title, items, L, bagian, empty }: { title: string; items: MySession[]; L: Awaited<ReturnType<typeof loadLookups>>; bagian: (iso: string) => string; empty?: string }) {
  if (!items.length && !empty) return null;
  let last = "";
  return (
    <Card title={title}>
      {!items.length ? <p className="text-sm text-slate-500">{empty}</p> : (
        <ul>
          {items.map((m) => {
            const b = bagian(m.s.mulai_at);
            const head = b !== last ? ((last = b), b) : null;
            return (
              <li key={m.a.id}>
                {head && <div className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-400 first:mt-0">{head}</div>}
                <Link prefetch={false} href={m.phase === "live" || m.phase === "hadir" ? `/sesi/live/${m.a.id}` : "/sesi"} className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
                  <span className="w-[92px] shrink-0 text-sm font-semibold tabular-nums">{fmtRange(m.s.mulai_at, m.s.selesai_at)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm">{L.brandName(m.s.brand_id)} <PlatformTag nama={L.platformName(m.s.platform_id)} kode={L.platform.get(m.s.platform_id)?.kode} /></span>
                    <span className="block truncate text-xs text-slate-500">{m.a.peran.toUpperCase()} · {L.studioName(m.s.studio_id)}{m.partners.length ? ` · dengan ${m.partners.map((p) => p.nama).join(", ")}` : ""}</span>
                  </span>
                  <PhaseBadge phase={m.phase} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
