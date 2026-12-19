import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole, isHostOrOp, ROLE_NAMES } from "@/lib/rbac";
import { loadLookups, scopeByBrand, sessionLabel } from "@/lib/domain/common";
import { addDays, fmtDateTime, fmtTime, todayWib } from "@/lib/time";
import { perluKeputusan, slotKelas } from "@/lib/domain/slot";
import { Ikon, IconLabel, LiveBadge, Orang, PlatformChip, SlotChip } from "@/components/icons";
import type { ReactNode } from "react";
import { Alert, Card, PageHeader, Stat, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ ditolak?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const [sessions, assignments, reports, weeks, leaves, swaps, adjustments, approvals, requests, notifs, L] = await Promise.all([
    all("live_sessions"),
    all("session_assignments"),
    all("live_reports"),
    all("schedule_weeks"),
    all("leave_requests"),
    all("swap_requests"),
    all("adjustments"),
    all("payment_approvals"),
    all("payment_requests"),
    all("notifications"),
    loadLookups(),
  ]);
  const today = todayWib();
  const tomorrow = addDays(today, 1);
  const worker = isHostOrOp(u);
  const mgr = hasRole(u, "super_admin", "manager", "koordinator");

  const myAssign = assignments.filter((a) => a.user_id === u.id && !["batal", "diganti"].includes(a.status));
  const mySessions = myAssign
    .map((a) => ({ a, s: sessions.find((s) => s.id === a.session_id) }))
    .filter((x) => x.s && (x.s.tanggal === today || x.s.tanggal === tomorrow))
    .sort((x, y) => x.s!.mulai_at.localeCompare(y.s!.mulai_at));

  const scopedSessions = scopeByBrand(u, sessions);
  const scopedIds = new Set(scopedSessions.map((s) => s.id));
  const pendingReports = reports.filter((r) => r.status === "diajukan" && scopedIds.has(r.session_id)).length;
  const pendingWeeks = scopeByBrand(u, weeks).filter((w) => w.status === "menunggu_approval").length;
  const draftWeeks = scopeByBrand(u, weeks).filter((w) => w.status === "draf" || w.status === "revisi").length;
  const pendingLeaves = leaves.filter((l) => l.status === "diajukan").length + swaps.filter((s) => s.status === "diajukan").length;
  const pendingAdj = adjustments.filter((a) => a.status === "diajukan" && a.pengaju_id !== u.id).length;
  // Klasifikasi slot dihitung dari penugasan aktif (Dokumen Revisi poin 3).
  const activeAsg = new Map<string, { host: string[]; op: string[] }>();
  for (const a of assignments) {
    if (["batal", "diganti"].includes(a.status)) continue;
    const v = activeAsg.get(a.session_id) ?? { host: [], op: [] };
    (a.peran === "op" ? v.op : v.host).push(a.user_id);
    activeAsg.set(a.session_id, v);
  }
  const kelasSesi = (s: (typeof sessions)[number]) => { const v = activeAsg.get(s.id); return slotKelas(s, v?.host.length ?? 0, v?.op.length ?? 0); };
  const emptyToday = scopedSessions.filter((s) => s.tanggal >= today && s.tanggal <= addDays(today, 3) && perluKeputusan(kelasSesi(s))).length;
  // Widget "hari ini" ala timesheet: siapa live, siapa standby, slot kosong, jam.
  const nowIso = new Date().toISOString();
  const in2h = new Date(Date.now() + 2 * 3_600_000).toISOString();
  const todays = scopedSessions.filter((s) => s.tanggal === today && s.status !== "batal").sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
  const liveNow = todays.filter((s) => s.status === "berjalan" || (s.mulai_at <= nowIso && s.selesai_at > nowIso && s.status !== "selesai" && !perluKeputusan(kelasSesi(s))));
  const standby = todays.filter((s) => s.mulai_at > nowIso && s.mulai_at <= in2h && !perluKeputusan(kelasSesi(s)));
  const kosongHariIni = todays.filter((s) => perluKeputusan(kelasSesi(s)) && s.selesai_at > nowIso);
  const jamHariIni = todays.reduce((t, s) => t + (new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 3_600_000, 0);
  const jamSelesai = todays.filter((s) => s.selesai_at <= nowIso || s.status === "selesai").reduce((t, s) => t + (new Date(s.selesai_at).getTime() - new Date(s.mulai_at).getTime()) / 3_600_000, 0);
  const myApprovals = approvals.filter((a) => a.user_id === u.id && !a.keputusan && requests.some((r) => r.id === a.request_id && r.status === "diajukan")).length;
  const unread = notifs.filter((n) => n.user_id === u.id && n.kanal === "aplikasi" && n.status !== "dibaca");

  return (
    <div className="space-y-5">
      <PageHeader title={`Halo, ${u.nama}`} desc={u.roles.map((r) => ROLE_NAMES[r]).join(" · ") || "Akun belum punya peran. Hubungi Super Admin."} />
      {sp.ditolak && <Alert tone="red">Anda tidak punya akses ke halaman tersebut.</Alert>}

      {worker && (
        <Card title="Sesi hari ini dan besok" actions={<Link prefetch={false} href="/sesi" className="text-sm text-indigo-700">Buka Sesi & Absen →</Link>}>
          {mySessions.length === 0 ? (
            <p className="text-sm text-slate-500">Tidak ada sesi hari ini atau besok.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {mySessions.map(({ a, s }) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <div className="font-medium">{sessionLabel(s!, L)}</div>
                    <div className="flex items-center gap-2 text-xs text-slate-500"><IconLabel icon={Ikon.studio}>{L.studioName(s!.studio_id)}</IconLabel><IconLabel icon={a.peran === "op" ? Ikon.op : Ikon.host}>{a.peran.toUpperCase()}</IconLabel></div>
                  </div>
                  <span className="flex items-center gap-1">{s!.status === "berjalan" && <LiveBadge />}<StatusBadge status={a.status} /></span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {(mgr || hasRole(u, "brand_approval")) && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <TodayCard icon={Ikon.live} title="Sedang live" count={liveNow.length} tone="rose">
            {liveNow.map((s) => (
              <li key={s.id} className="flex items-center gap-1"><LiveBadge /><PlatformChip nama={L.platformName(s.platform_id)} />{(activeAsg.get(s.id)?.host ?? []).map((id) => <Orang key={id} nama={L.userName(id)} />)}</li>
            ))}
          </TodayCard>
          <TodayCard icon={Ikon.standby} title="Standby (≤ 2 jam lagi)" count={standby.length} tone="sky">
            {standby.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-1"><span className="font-medium">{fmtTime(s.mulai_at)}</span><PlatformChip nama={L.platformName(s.platform_id)} />{(activeAsg.get(s.id)?.host ?? []).map((id) => <Orang key={id} nama={L.userName(id)} />)}</li>
            ))}
          </TodayCard>
          <TodayCard icon={Ikon.kosong} title="Slot tanpa host hari ini" count={kosongHariIni.length} tone={kosongHariIni.length ? "amber" : "emerald"}>
            {kosongHariIni.map((s) => (
              <li key={s.id}><Link prefetch={false} href={`/jadwal/sesi/${s.id}`} className="flex flex-wrap items-center gap-1 hover:underline"><span className="font-medium">{fmtTime(s.mulai_at)}</span><PlatformChip nama={L.platformName(s.platform_id)} /><SlotChip kelas={kelasSesi(s)} /></Link></li>
            ))}
          </TodayCard>
          <TodayCard icon={Ikon.jam} title="Jam live hari ini" count={`${jamSelesai.toLocaleString("id-ID", { maximumFractionDigits: 1 })} / ${jamHariIni.toLocaleString("id-ID", { maximumFractionDigits: 1 })} jam`} tone="indigo">
            <li className="text-slate-500">{todays.length} slot terjadwal · {todays.filter((s) => s.status === "selesai").length} selesai</li>
            <li><div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-indigo-500" style={{ width: `${jamHariIni ? Math.min(100, (jamSelesai / jamHariIni) * 100) : 0}%` }} /></div></li>
          </TodayCard>
        </div>
      )}

      {(mgr || hasRole(u, "brand_approval", "signatory", "finance")) && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {mgr && <Stat label="Draf jadwal perlu disusun" value={draftWeeks} href="/jadwal" />}
          {hasRole(u, "super_admin", "manager", "brand_approval") && <Stat label="Jadwal menunggu approval" value={pendingWeeks} href="/jadwal" />}
          {(mgr || hasRole(u, "brand_approval")) && <Stat label="Slot tanpa host (H-0 s/d H-3)" value={emptyToday} href="/jadwal" />}
          {(mgr || hasRole(u, "brand_approval")) && <Stat label="Laporan menunggu verifikasi" value={pendingReports} href="/tracker" />}
          {mgr && <Stat label="Pengajuan izin/tukar" value={pendingLeaves} href="/pengajuan" />}
          {(mgr || hasRole(u, "brand_approval")) && <Stat label="Catatan manual menunggu" value={pendingAdj} href="/penyesuaian" />}
          {hasRole(u, "signatory", "manager", "super_admin") && <Stat label="Pembayaran menunggu saya" value={myApprovals} href="/pembayaran" />}
        </div>
      )}

      <Card title="Notifikasi terbaru" actions={<Link prefetch={false} href="/notifikasi" className="text-sm text-indigo-700">Semua →</Link>}>
        {unread.length === 0 ? (
          <p className="text-sm text-slate-500">Tidak ada notifikasi baru.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {unread
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .slice(0, 6)
              .map((n) => (
                <li key={n.id} className="py-2 text-sm">
                  <div className="font-medium">{n.judul}</div>
                  <div className="text-slate-600">{n.isi}</div>
                  <div className="text-xs text-slate-400">{fmtDateTime(n.created_at)}</div>
                </li>
              ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const TODAY_TONE = { rose: "text-rose-600", sky: "text-sky-600", amber: "text-amber-600", emerald: "text-emerald-600", indigo: "text-indigo-600" } as const;

function TodayCard({ icon: I, title, count, tone, children }: { icon: (typeof Ikon)[keyof typeof Ikon]; title: string; count: ReactNode; tone: keyof typeof TODAY_TONE; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-xs text-slate-500"><I className={"h-4 w-4 " + TODAY_TONE[tone]} aria-hidden />{title}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{count}</div>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">{children}</ul>
    </section>
  );
}
