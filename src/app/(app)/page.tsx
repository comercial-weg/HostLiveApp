import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { hasRole, isHostOrOp, ROLE_NAMES } from "@/lib/rbac";
import { loadLookups, scopeByBrand, sessionLabel } from "@/lib/domain/common";
import { addDays, fmtDateTime, todayWib } from "@/lib/time";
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
  const emptyToday = scopedSessions.filter((s) => s.status === "kosong" && s.tanggal >= today && s.tanggal <= addDays(today, 3)).length;
  const myApprovals = approvals.filter((a) => a.user_id === u.id && !a.keputusan && requests.some((r) => r.id === a.request_id && r.status === "diajukan")).length;
  const unread = notifs.filter((n) => n.user_id === u.id && n.kanal === "aplikasi" && n.status !== "dibaca");

  return (
    <div className="space-y-5">
      <PageHeader title={`Halo, ${u.nama}`} desc={u.roles.map((r) => ROLE_NAMES[r]).join(" · ") || "Akun belum punya peran. Hubungi Super Admin."} />
      {sp.ditolak && <Alert tone="red">Anda tidak punya akses ke halaman tersebut.</Alert>}

      {worker && (
        <Card title="Sesi hari ini dan besok" actions={<Link href="/sesi" className="text-sm text-indigo-700">Buka Sesi & Absen →</Link>}>
          {mySessions.length === 0 ? (
            <p className="text-sm text-slate-500">Tidak ada sesi hari ini atau besok.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {mySessions.map(({ a, s }) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <div className="font-medium">{sessionLabel(s!, L)}</div>
                    <div className="text-xs text-slate-500">{L.studioName(s!.studio_id)} · {a.peran.toUpperCase()}</div>
                  </div>
                  <StatusBadge status={a.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {(mgr || hasRole(u, "brand_approval", "signatory", "finance")) && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {mgr && <Stat label="Draf jadwal perlu disusun" value={draftWeeks} href="/jadwal" />}
          {hasRole(u, "super_admin", "manager", "brand_approval") && <Stat label="Jadwal menunggu approval" value={pendingWeeks} href="/jadwal" />}
          {(mgr || hasRole(u, "brand_approval")) && <Stat label="Slot kosong (H-0 s/d H-3)" value={emptyToday} href="/jadwal" />}
          {(mgr || hasRole(u, "brand_approval")) && <Stat label="Laporan menunggu verifikasi" value={pendingReports} href="/tracker" />}
          {mgr && <Stat label="Pengajuan izin/tukar" value={pendingLeaves} href="/pengajuan" />}
          {(mgr || hasRole(u, "brand_approval")) && <Stat label="Catatan manual menunggu" value={pendingAdj} href="/penyesuaian" />}
          {hasRole(u, "signatory", "manager", "super_admin") && <Stat label="Pembayaran menunggu saya" value={myApprovals} href="/pembayaran" />}
        </div>
      )}

      <Card title="Notifikasi terbaru" actions={<Link href="/notifikasi" className="text-sm text-indigo-700">Semua →</Link>}>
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
