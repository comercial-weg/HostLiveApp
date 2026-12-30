import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, Row } from "@/lib/db";
import { hasRole } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { loadLookups, sessionLabel } from "@/lib/domain/common";
import { EventLabel, eventLabel, eventRules } from "@/lib/domain/event-label";
import { EventBadge } from "@/components/event-badge";
import { activeAssignments, computeMetrics, isTrackerVerifier, reconciliations, sessionsMissingReport, slotAverages, slotKey } from "@/lib/domain/tracker";
import { Card, PageHeader, StatusBadge, Table, Td, input, num, pct, rupiah, cx, chip, chipRow, btn } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { Form, Submit } from "@/components/form";
import { addDays, fmtDateTime, todayWib } from "@/lib/time";
import { ReportBadges } from "./_view";
import { reconcileAction, remindAction, verifyAction } from "./actions";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "antrian", label: "Menunggu verifikasi" },
  { key: "belum", label: "Belum ada laporan" },
  { key: "semua", label: "Semua laporan" },
  { key: "rekonsiliasi", label: "Rekonsiliasi mingguan" },
];

export default async function TrackerPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("tracker");
  if (!hasRole(u, "super_admin", "manager", "koordinator", "brand_approval")) redirect("/");
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "antrian";
  const verifier = isTrackerVerifier(u);
  const brand = sp.brand ?? "";
  const from = sp.from || addDays(todayWib(), -13);
  const to = sp.to || todayWib();
  const [L, sessions, reports, assignments, evidence, campaigns, settings] = await Promise.all([
    loadLookups(), all("live_sessions"), all("live_reports"), all("session_assignments"), all("report_evidence"), all("campaigns"), getSettings(),
  ]);
  const cj = new Map(campaigns.map((c) => [c.id, c.jenis]));
  const rules = eventRules(settings);
  const sesMap = new Map(sessions.map((s) => [s.id, s]));
  const avg = slotAverages(reports, sesMap);
  const brands = L.brands.filter((b) => u.brandIds === "all" || u.brandIds.includes(b.id));

  const scoped = reports
    .map((r) => ({ r, s: sesMap.get(r.session_id)! }))
    .filter((x) => x.s && (u.brandIds === "all" || u.brandIds.includes(x.s.brand_id)) && (!brand || x.s.brand_id === brand));
  const queue = scoped
    .filter((x) => (tab === "antrian" ? x.r.status === "diajukan" : x.s.tanggal >= from && x.s.tanggal <= to))
    .sort((a, b) => (tab === "antrian" ? a.s.mulai_at.localeCompare(b.s.mulai_at) : b.s.mulai_at.localeCompare(a.s.mulai_at)));
  const counts = {
    antrian: scoped.filter((x) => x.r.status === "diajukan").length,
  };

  const qs = (extra: Record<string, string>) => new URLSearchParams({ ...(brand ? { brand } : {}), ...(sp.from ? { from } : {}), ...(sp.to ? { to } : {}), ...extra }).toString();

  return (
    <div className="space-y-4">
      <PageHeader title="Tracker & verifikasi" desc="Hanya laporan berstatus diverifikasi yang masuk dashboard, leaderboard, dan perhitungan bayar." />
      <div className={chipRow}>
        {TABS.map((t) => (
          <Link prefetch={false} key={t.key} href={`/tracker?${qs({ tab: t.key })}`} aria-current={tab === t.key ? "page" : undefined} className={chip(tab === t.key)}>
            {t.label}{t.key === "antrian" && counts.antrian ? ` (${counts.antrian})` : ""}
          </Link>
        ))}
      </div>
      <AutoForm action="/tracker" className="grid grid-cols-2 gap-2 text-sm sm:flex sm:flex-wrap sm:items-end">
        <input type="hidden" name="tab" value={tab} />
        <label>Brand
          <select name="brand" defaultValue={brand} className={input}>
            <option value="">Semua brand</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
          </select>
        </label>
        {tab !== "antrian" && tab !== "belum" && (
          <>
            <label>Dari<input type="date" name="from" defaultValue={from} className={input} /></label>
            <label>Sampai<input type="date" name="to" defaultValue={to} className={input} /></label>
          </>
        )}
        <noscript><button className={btn.secondary}>Terapkan</button></noscript>
      </AutoForm>

      {(tab === "antrian" || tab === "semua") && (
        <Card>
          <Form action={verifyAction}>
            <Table head={[verifier && tab === "antrian" ? "Pilih" : "", "Sesi", "Host / OP", "GMV", "Views", "Pesanan", "GMV/jam", "Indeks slot", "Tanda", "Status", ""]} empty={!queue.length}>
              {queue.map(({ r, s }) => {
                const asg = activeAssignments(assignments, s.id);
                const hasOp = asg.some((a) => a.peran === "op");
                const m = computeMetrics(r, s, { slotAvgGmvJam: avg.get(slotKey(s)) });
                const ev = evidence.some((e) => e.report_id === r.id);
                return (
                  <tr key={r.id}>
                    <Td>{verifier && r.status === "diajukan" && <input type="checkbox" name="report_id" value={r.id} className="h-4 w-4 accent-link" />}</Td>
                    <Td><Link prefetch={false} href={`/tracker/${s.id}`} className="text-link hover:underline">{sessionLabel(s, L)}</Link><EventBadge label={eventLabel(s, cj, rules)} /></Td>
                    <Td className="text-xs">{asg.map((a) => `${L.userName(a.user_id)}${a.peran === "op" ? " (OP)" : ""}`).join(", ")}</Td>
                    <Td className="tabular-nums">{rupiah(r.gmv)}</Td>
                    <Td className="tabular-nums">{num(r.views)}</Td>
                    <Td className="tabular-nums">{num(r.pesanan)}</Td>
                    <Td className="tabular-nums">{rupiah(m.gmv_jam)}</Td>
                    <Td className="tabular-nums">{num(m.indeks_slot)}</Td>
                    <Td><ReportBadges r={{ ...r, ada_screenshot: r.ada_screenshot || ev }} hasOp={hasOp} /></Td>
                    <Td><StatusBadge status={r.status} /></Td>
                    <Td><Link prefetch={false} href={`/tracker/${s.id}`} className="text-xs text-link hover:underline">Detail</Link></Td>
                  </tr>
                );
              })}
            </Table>
            {verifier && tab === "antrian" && queue.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Submit>Verifikasi yang dipilih</Submit>
                <span className="text-xs text-slate-500">Laporan sesi ber-OP yang belum dikonfirmasi rekan akan dilewati.</span>
              </div>
            )}
          </Form>
        </Card>
      )}

      {tab === "belum" && <MissingReports u={u} verifier={verifier} brand={brand} L={L} reports={reports} assignments={assignments} label={(x) => eventLabel(x, cj, rules)} />}
      {tab === "rekonsiliasi" && <Reconciliation u={u} verifier={verifier} L={L} brands={brands} />}
    </div>
  );
}

type U = Awaited<ReturnType<typeof requireUser>>;
type LK = Awaited<ReturnType<typeof loadLookups>>;

async function MissingReports({ u, verifier, brand, L, reports, assignments, label }: { u: U; verifier: boolean; brand: string; L: LK; reports: Row<"live_reports">[]; assignments: Row<"session_assignments">[]; label: (s: Row<"live_sessions">) => EventLabel }) {
    const missing = (await sessionsMissingReport(u)).filter((s) => !brand || s.brand_id === brand);
    const repBy = new Map(reports.map((r) => [r.session_id, r]));
    return (
      <Card title={`Sesi selesai tanpa laporan diajukan (${missing.length})`}>
        <Form action={remindAction}>
          <Table head={["", "Sesi", "Bertugas", "Selesai", "Status laporan"]} empty={!missing.length}>
            {missing.map((s) => (
              <tr key={s.id}>
                <Td>{verifier && <input type="checkbox" name="session_id" value={s.id} defaultChecked className="h-4 w-4 accent-link" />}</Td>
                <Td><Link prefetch={false} className="text-link hover:underline" href={`/sesi/${s.id}/laporan`}>{sessionLabel(s, L)}</Link><EventBadge label={label(s)} /></Td>
                <Td className="text-xs">{activeAssignments(assignments, s.id).map((a) => L.userName(a.user_id)).join(", ")}</Td>
                <Td>{fmtDateTime(s.selesai_at)}</Td>
                <Td><StatusBadge status={repBy.get(s.id)?.status ?? "belum_diisi"} /></Td>
              </tr>
            ))}
          </Table>
          {verifier && missing.length > 0 && <div className="mt-3"><Submit kind="secondary">Kirim pengingat ke OP, host, dan Koordinator</Submit></div>}
        </Form>
      </Card>
    );
  }

async function Reconciliation({ u, verifier, L, brands }: { u: U; verifier: boolean; L: LK; brands: Row<"brands">[] }) {
    const logs = await reconciliations(u);
    return (
      <div className="space-y-4">
        {verifier && (
          <Card title="Input GMV harian dari ekspor Seller Center">
            <Form action={reconcileAction} className="grid gap-3 sm:grid-cols-5" resetOnSuccess>
              <label className="text-sm">Tanggal<input type="date" name="tanggal" defaultValue={addDays(todayWib(), -1)} className={input} required /></label>
              <label className="text-sm">Brand
                <select name="brand_id" className={input} required>
                  {brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
                </select>
              </label>
              <label className="text-sm">Platform
                <select name="platform_id" className={input} required>
                  {L.platforms.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
                </select>
              </label>
              <label className="text-sm">GMV Seller Center (Rp)<input type="number" min={0} name="gmv_seller_center" className={input} required /></label>
              <div className="flex items-end"><Submit className="w-full">Cocokkan</Submit></div>
            </Form>
            <p className="mt-2 text-xs text-slate-500">Total tracker dihitung dari laporan diajukan/diverifikasi di tanggal itu. Selisih di atas 5% muncul sebagai temuan.</p>
          </Card>
        )}
        <Card title="Hasil rekonsiliasi">
          <Table head={["Tanggal", "Brand", "Platform", "GMV Seller Center", "GMV tracker", "Selisih", "Hasil", "Dicatat"]} empty={!logs.length}>
            {logs.map((l) => (
              <tr key={l.id}>
                <Td>{l.data.tanggal}</Td>
                <Td>{L.brandName(l.data.brand_id)}</Td>
                <Td>{L.platformName(l.data.platform_id)}</Td>
                <Td className="tabular-nums">{rupiah(l.data.gmv_seller_center)}</Td>
                <Td className="tabular-nums">{rupiah(l.data.gmv_tracker)}</Td>
                <Td className="tabular-nums">{pct(l.data.selisih_pct)}</Td>
                <Td><StatusBadge status={l.status === "cocok" ? "valid" : "ditolak"} /> {l.status === "cocok" ? "cocok" : "temuan"}</Td>
                <Td className="text-xs">{L.userName(l.created_by)} · {fmtDateTime(l.created_at)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    );
  }
