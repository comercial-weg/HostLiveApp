import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { can, canSeeBrand, hasRole, ownOnly } from "@/lib/rbac";
import { loadLookups, scopeByBrand, sessionMinutes } from "@/lib/domain/common";
import { KEPUTUSAN_SLOT, findWeek, isActiveAssignment, weekIssues } from "@/lib/domain/schedule";
import { addDays, fmtDate, fmtDateTime, fmtRange, mondayOf, namaHari, todayWib } from "@/lib/time";
import { Alert, Badge, Card, Field, PageHeader, StatusBadge, btn, input, cx } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { addSessionAction, approveEmptyManyAction, decisionManyAction, generateAction, weekAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function JadwalPage({ searchParams }: { searchParams: Promise<{ brand?: string; minggu?: string }> }) {
  const u = await requireUser("jadwal");
  if (ownOnly(u, "jadwal")) redirect("/saya/jadwal");
  const sp = await searchParams;
  const L = await loadLookups();
  const brands = scopeByBrand(u, L.brands.filter((b) => b.aktif).map((b) => ({ ...b, brand_id: b.id })));
  if (!brands.length) {
    return (
      <div>
        <PageHeader title="Jadwal" />
        <Alert>Belum ada brand aktif yang bisa Anda akses. Super Admin perlu mengisi brand di Data Master.</Alert>
      </div>
    );
  }
  const brandId = sp.brand && canSeeBrand(u, sp.brand) ? sp.brand : brands[0].id;
  const monday = mondayOf(sp.minggu || addDays(todayWib(), 7));
  const week = await findWeek(brandId, monday);
  const canManage = can(u, "jadwal", "K");
  const canApprove = hasRole(u, "super_admin") || (hasRole(u, "brand_approval") && canSeeBrand(u, brandId));
  const q = (b: string, m: string) => `/jadwal?brand=${b}&minggu=${m}`;

  const header = (
    <PageHeader
      title="Susun & Approval Jadwal"
      desc={`${L.brandName(brandId)} · ${fmtDate(monday)} – ${fmtDate(addDays(monday, 6))}`}
      actions={
        <>
          <Link className={btn.secondary} href={q(brandId, addDays(monday, -7))}>←</Link>
          <Link className={btn.secondary} href={q(brandId, mondayOf(todayWib()))}>Minggu ini</Link>
          <Link className={btn.secondary} href={q(brandId, addDays(monday, 7))}>→</Link>
        </>
      }
    />
  );
  const brandTabs = (
    <div className="mb-4 flex flex-wrap gap-2">
      {brands.map((b) => (
        <Link key={b.id} href={q(b.id, monday)} className={cx("rounded-full px-3 py-1 text-sm", b.id === brandId ? "bg-indigo-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200")}>{b.nama}</Link>
      ))}
    </div>
  );

  if (!week) {
    return (
      <div>
        {header}
        {brandTabs}
        <Card title="Belum ada jadwal minggu ini">
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Form action={generateAction}>
                <input type="hidden" name="brand_id" value={brandId} />
                <input type="hidden" name="minggu" value={monday} />
                <input type="hidden" name="mode" value="template" />
                <Submit>Buat draf dari template slot</Submit>
              </Form>
              <Form action={generateAction}>
                <input type="hidden" name="brand_id" value={brandId} />
                <input type="hidden" name="minggu" value={monday} />
                <input type="hidden" name="mode" value="salin" />
                <Submit kind="secondary">Salin jadwal minggu lalu</Submit>
              </Form>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Koordinator belum menyusun jadwal.</p>
          )}
        </Card>
      </div>
    );
  }

  const [sessionsAll, assignments, issues] = await Promise.all([
    all("live_sessions"), all("session_assignments"), weekIssues(week.id),
  ]);
  const sessions = sessionsAll.filter((s) => s.week_id === week.id).sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
  const asgBySession = new Map<string, typeof assignments>();
  for (const a of assignments) if (isActiveAssignment(a)) asgBySession.set(a.session_id, [...(asgBySession.get(a.session_id) ?? []), a]);
  const openViol = new Set(issues.pelanggaranTerbuka.map((v) => v.assignment_id));
  const totalJam = sessions.filter((s) => s.status !== "batal").reduce((t, s) => t + sessionMinutes(s) / 60, 0);
  const editable = canManage && week.status !== "menunggu_approval";

  return (
    <div>
      {header}
      {brandTabs}
      <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto]">
        <Card>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>Status: <StatusBadge status={week.status} /></span>
            <span>{sessions.filter((s) => s.status !== "batal").length} slot · {totalJam.toLocaleString("id-ID")} jam</span>
            <span className="text-rose-700">{issues.slotKosong.length} kosong ({issues.jamKosong.toLocaleString("id-ID")} jam)</span>
            {week.approved_at && <span className="text-xs text-slate-500">Disetujui {L.userName(week.approved_by)} {fmtDateTime(week.approved_at)}</span>}
            {week.published_at && <span className="text-xs text-slate-500">Terbit {fmtDateTime(week.published_at)}</span>}
          </div>
          {week.status === "revisi" && week.catatan_revisi && <div className="mt-2"><Alert>Catatan revisi: {week.catatan_revisi}</Alert></div>}
          {(issues.kosongTanpaKeputusan.length > 0 || issues.dikosongkanBelumDisetujui.length > 0 || issues.pelanggaranTerbuka.length > 0) && (
            <ul className="mt-2 list-inside list-disc text-xs text-amber-800">
              {issues.kosongTanpaKeputusan.length > 0 && <li>{issues.kosongTanpaKeputusan.length} slot kosong belum diberi keputusan</li>}
              {issues.dikosongkanBelumDisetujui.length > 0 && <li>{issues.dikosongkanBelumDisetujui.length} slot &quot;dikosongkan&quot; menunggu persetujuan Brand Approval</li>}
              {issues.pelanggaranTerbuka.length > 0 && <li>{issues.pelanggaranTerbuka.length} pelanggaran aturan belum diberi alasan pengecualian</li>}
            </ul>
          )}
          {editable && issues.kosongTanpaKeputusan.length > 0 && (
            <Form action={decisionManyAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-sm">
              <input type="hidden" name="week_id" value={week.id} />
              <span className="text-slate-600">Semua {issues.kosongTanpaKeputusan.length} slot kosong:</span>
              <select name="keputusan" className={input + " w-auto"} defaultValue="cari_freelance">
                {Object.entries(KEPUTUSAN_SLOT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input name="alasan" placeholder="Alasan (wajib jika dikosongkan)" className={input + " w-56"} />
              <Submit kind="secondary">Terapkan</Submit>
            </Form>
          )}
          {canApprove && issues.dikosongkanBelumDisetujui.length > 0 && (
            <Form action={approveEmptyManyAction} className="mt-3 border-t border-slate-100 pt-3">
              <input type="hidden" name="week_id" value={week.id} />
              <Submit kind="secondary">Setujui {issues.dikosongkanBelumDisetujui.length} slot yang dikosongkan</Submit>
            </Form>
          )}
        </Card>
        <div className="flex flex-wrap items-start gap-2">
          {canManage && ["draf", "revisi"].includes(week.status) && (
            <Form action={weekAction}><input type="hidden" name="week_id" value={week.id} /><input type="hidden" name="op" value="ajukan" /><Submit>Ajukan ke Brand Approval</Submit></Form>
          )}
          {canApprove && week.status === "menunggu_approval" && (
            <>
              <Form action={weekAction}><input type="hidden" name="week_id" value={week.id} /><input type="hidden" name="op" value="setujui" /><Submit>Setujui jadwal</Submit></Form>
              <Form action={weekAction} className="flex gap-1">
                <input type="hidden" name="week_id" value={week.id} /><input type="hidden" name="op" value="revisi" />
                <input name="catatan" placeholder="Catatan revisi" className={input + " w-44"} required />
                <Submit kind="secondary">Minta revisi</Submit>
              </Form>
            </>
          )}
          {canManage && week.status === "disetujui" && (
            <Form action={weekAction}><input type="hidden" name="week_id" value={week.id} /><input type="hidden" name="op" value="terbit" /><Submit>Terbitkan jadwal</Submit></Form>
          )}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map((date) => {
          const day = sessions.filter((s) => s.tanggal === date);
          return (
            <Card key={date} title={<span>{namaHari(new Date(date + "T00:00:00Z").getUTCDay())} <span className="font-normal text-slate-500">{fmtDate(date)}</span></span>}>
              {!day.length && <div className="text-xs text-slate-400">Tidak ada slot</div>}
              <div className="space-y-2">
                {day.map((s) => {
                  const asg = asgBySession.get(s.id) ?? [];
                  const hosts = asg.filter((a) => a.peran === "host");
                  const ops = asg.filter((a) => a.peran === "op");
                  const warn = asg.some((a) => openViol.has(a.id));
                  return (
                    <Link key={s.id} href={`/jadwal/sesi/${s.id}`} className={cx("block rounded-lg border p-2 text-xs hover:border-indigo-300", s.status === "kosong" ? "border-rose-200 bg-rose-50" : s.status === "batal" ? "border-slate-200 bg-slate-50 opacity-60" : "border-slate-200 bg-white")}>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold">{fmtRange(s.mulai_at, s.selesai_at)}</span>
                        <span className="flex gap-1">{s.campaign_id && <Badge tone="violet">kampanye</Badge>}<StatusBadge status={s.status} /></span>
                      </div>
                      <div className="text-slate-600">{L.platformName(s.platform_id)} · {L.studioName(s.studio_id)}</div>
                      <div className="mt-1">🎤 {hosts.map((a) => L.userName(a.user_id)).join(", ") || <span className="text-rose-700">host kosong</span>}{(s.butuh_host ?? 1) > 1 ? ` (${hosts.length}/${s.butuh_host})` : ""}</div>
                      {(s.butuh_op ?? 0) > 0 && <div>🛠 {ops.map((a) => L.userName(a.user_id)).join(", ") || <span className="text-rose-700">OP kosong</span>}</div>}
                      {s.status === "kosong" && (
                        <div className="mt-1 text-[11px]">{s.keputusan_slot_kosong ? <>Keputusan: {KEPUTUSAN_SLOT[s.keputusan_slot_kosong as keyof typeof KEPUTUSAN_SLOT] ?? s.keputusan_slot_kosong}{s.keputusan_slot_kosong === "dikosongkan" && !s.disetujui_brand_oleh ? " (menunggu BA)" : ""}</> : <span className="text-rose-700">belum ada keputusan</span>}</div>
                      )}
                      {warn && <div className="mt-1 text-amber-700">⚠ pelanggaran aturan perlu alasan</div>}
                    </Link>
                  );
                })}
              </div>
            </Card>
          );
        })}
      </div>

      {editable && (
        <Card title="Tambah slot di luar template" className="mt-4">
          <Form action={addSessionAction} className="grid gap-2 sm:grid-cols-4 lg:grid-cols-8" resetOnSuccess>
            <input type="hidden" name="week_id" value={week.id} />
            <Field label="Tanggal"><input type="date" name="tanggal" min={monday} max={addDays(monday, 6)} className={input} required /></Field>
            <Field label="Platform">
              <select name="platform_id" className={input} required>{L.platforms.filter((p) => p.aktif).map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select>
            </Field>
            <Field label="Studio">
              <select name="studio_id" className={input} required>{L.studios.filter((p) => p.aktif).map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select>
            </Field>
            <Field label="Mulai"><input type="time" name="jam_mulai" className={input} required /></Field>
            <Field label="Selesai"><input type="time" name="jam_selesai" className={input} required /></Field>
            <Field label="Host"><input type="number" name="butuh_host" defaultValue={1} min={1} className={input} /></Field>
            <Field label="OP"><input type="number" name="butuh_op" defaultValue={0} min={0} className={input} /></Field>
            <div className="flex items-end"><Submit>Tambah</Submit></div>
          </Form>
        </Card>
      )}
    </div>
  );
}
