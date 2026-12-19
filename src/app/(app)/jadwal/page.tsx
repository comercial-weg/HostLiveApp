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
import { SLOT_KELAS, perluKeputusan, type SlotKelas } from "@/lib/domain/slot";
import { Ikon, IconLabel, LiveBadge, Orang, PlatformChip, SlotChip, platformAksen } from "@/components/icons";
import { addSessionAction, approveEmptyManyAction, decisionManyAction, generateAction, weekAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function JadwalPage({ searchParams }: { searchParams: Promise<{ brand?: string; minggu?: string; platform?: string }> }) {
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
  const platformId = sp.platform && L.platforms.some((p) => p.id === sp.platform) ? sp.platform : "";
  const q = (b: string, m: string, p = platformId) => `/jadwal?brand=${b}&minggu=${m}${p ? `&platform=${p}` : ""}`;

  const header = (
    <PageHeader
      title="Susun & Approval Jadwal"
      desc={`${L.brandName(brandId)} · ${fmtDate(monday)} – ${fmtDate(addDays(monday, 6))}`}
      actions={
        <>
          <Link prefetch={false} className={btn.secondary} href={q(brandId, addDays(monday, -7))}>←</Link>
          <Link prefetch={false} className={btn.secondary} href={q(brandId, mondayOf(todayWib()))}>Minggu ini</Link>
          <Link prefetch={false} className={btn.secondary} href={q(brandId, addDays(monday, 7))}>→</Link>
        </>
      }
    />
  );
  const pill = (on: boolean) => cx("rounded-full px-3 py-1 text-sm", on ? "bg-indigo-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200");
  const brandTabs = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {brands.map((b) => (
        <Link prefetch={false} key={b.id} href={q(b.id, monday)} className={pill(b.id === brandId)}>{b.nama}</Link>
      ))}
      <span className="mx-1 h-5 w-px bg-slate-200" />
      <Link prefetch={false} href={q(brandId, monday, "")} className={pill(!platformId)}>Semua platform</Link>
      {L.platforms.filter((p) => p.aktif).map((p) => (
        <Link prefetch={false} key={p.id} href={q(brandId, monday, p.id)} className={pill(p.id === platformId)}>{p.nama}</Link>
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
  const sessionsWeek = sessionsAll.filter((s) => s.week_id === week.id).sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
  const sessions = platformId ? sessionsWeek.filter((s) => s.platform_id === platformId) : sessionsWeek;
  const asgBySession = new Map<string, typeof assignments>();
  for (const a of assignments) if (isActiveAssignment(a)) asgBySession.set(a.session_id, [...(asgBySession.get(a.session_id) ?? []), a]);
  const kelasOf = (id: string) => issues.kelasOf.get(id) ?? "batal";
  const hitung = (k: SlotKelas) => sessions.filter((s) => kelasOf(s.id) === k).length;
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const hariLabel = (date: string) => namaHari(new Date(date + "T00:00:00Z").getUTCDay());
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
            {(["lengkap", "tanpa_op", "tanpa_host", "kosong"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1"><SlotChip kelas={k} /><b>{hitung(k)}</b></span>
            ))}
            {week.approved_at && <span className="text-xs text-slate-500">Disetujui {L.userName(week.approved_by)} {fmtDateTime(week.approved_at)}</span>}
            {week.published_at && <span className="text-xs text-slate-500">Terbit {fmtDateTime(week.published_at)}</span>}
          </div>
          {week.status === "revisi" && week.catatan_revisi && <div className="mt-2"><Alert>Catatan revisi: {week.catatan_revisi}</Alert></div>}
          {(issues.kosongTanpaKeputusan.length > 0 || issues.dikosongkanBelumDisetujui.length > 0 || issues.pelanggaranTerbuka.length > 0) && (
            <ul className="mt-2 list-inside list-disc text-xs text-amber-800">
              {issues.kosongTanpaKeputusan.length > 0 && <li>{issues.kosongTanpaKeputusan.length} slot tanpa host belum diberi keputusan (slot yang host-nya terisi tapi tanpa OP tidak perlu keputusan)</li>}
              {issues.dikosongkanBelumDisetujui.length > 0 && <li>{issues.dikosongkanBelumDisetujui.length} slot &quot;dikosongkan&quot; menunggu persetujuan Brand Approval</li>}
              {issues.pelanggaranTerbuka.length > 0 && <li>{issues.pelanggaranTerbuka.length} pelanggaran aturan belum diberi alasan pengecualian</li>}
            </ul>
          )}
          {editable && issues.kosongTanpaKeputusan.length > 0 && (
            <Form action={decisionManyAction} className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-sm">
              <input type="hidden" name="week_id" value={week.id} />
              <span className="text-slate-600">Semua {issues.kosongTanpaKeputusan.length} slot tanpa host:</span>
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

      <Card title={<IconLabel icon={Ikon.jadwal}>Tabel jadwal minggu ini</IconLabel>} className="mb-4">
        <p className="mb-2 text-xs text-slate-500">Klik baris untuk melompat ke kartu slot di bawah. Hanya slot <b>kosong total</b> (host dan OP sama-sama kosong) yang ditandai merah.</p>
        <div className="-mx-4 overflow-x-auto sm:mx-0">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2 font-medium">Jam</th><th className="px-3 py-2 font-medium">Platform</th><th className="px-3 py-2 font-medium">Studio</th>
                <th className="px-3 py-2 font-medium"><IconLabel icon={Ikon.host}>Host</IconLabel></th><th className="px-3 py-2 font-medium"><IconLabel icon={Ikon.op}>OP</IconLabel></th><th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            {days.map((date) => {
              const day = sessions.filter((s) => s.tanggal === date);
              return (
                <tbody key={date}>
                  <tr className="bg-slate-50">
                    <th colSpan={6} className="px-3 py-1.5 text-left text-xs font-semibold text-slate-700">{hariLabel(date)}, {fmtDate(date)} <span className="font-normal text-slate-400">· {day.length} slot</span></th>
                  </tr>
                  {!day.length && <tr><td colSpan={6} className="px-3 py-1.5 text-xs text-slate-400">Tidak ada slot</td></tr>}
                  {day.map((s) => {
                    const asg = asgBySession.get(s.id) ?? [];
                    const hosts = asg.filter((a) => a.peran === "host");
                    const ops = asg.filter((a) => a.peran === "op");
                    const k = kelasOf(s.id);
                    const href = `#slot-${s.id}`;
                    return (
                      <tr key={s.id} className={cx("border-b border-slate-100 hover:bg-indigo-50/50", SLOT_KELAS[k].baris)}>
                        <td className="whitespace-nowrap px-3 py-1.5 font-medium"><a href={href} className="block">{fmtRange(s.mulai_at, s.selesai_at)}</a></td>
                        <td className="px-3 py-1.5"><a href={href}><PlatformChip nama={L.platformName(s.platform_id)} /></a></td>
                        <td className="px-3 py-1.5 text-slate-600"><a href={href} className="block">{L.studioName(s.studio_id)}</a></td>
                        <td className="px-3 py-1.5"><a href={href} className="flex flex-wrap gap-x-2">{hosts.length ? hosts.map((a) => <Orang key={a.id} nama={L.userName(a.user_id)} />) : <span className="text-slate-400">—</span>}</a></td>
                        <td className="px-3 py-1.5"><a href={href} className="flex flex-wrap gap-x-2">{ops.length ? ops.map((a) => <Orang key={a.id} nama={L.userName(a.user_id)} />) : <span className="text-slate-400">{(s.butuh_op ?? 0) > 0 ? "—" : "tidak perlu"}</span>}</a></td>
                        <td className="px-3 py-1.5"><a href={href} className="flex items-center gap-1"><SlotChip kelas={k} />{s.status === "berjalan" && <LiveBadge />}</a></td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
      </Card>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {days.map((date) => {
          const day = sessions.filter((s) => s.tanggal === date);
          return (
            <Card key={date} title={<span>{hariLabel(date)} <span className="font-normal text-slate-500">{fmtDate(date)}</span></span>}>
              {!day.length && <div className="text-xs text-slate-400">Tidak ada slot</div>}
              <div className="space-y-2">
                {day.map((s) => {
                  const asg = asgBySession.get(s.id) ?? [];
                  const hosts = asg.filter((a) => a.peran === "host");
                  const ops = asg.filter((a) => a.peran === "op");
                  const warn = asg.some((a) => openViol.has(a.id));
                  const k = kelasOf(s.id);
                  return (
                    <Link prefetch={false} id={`slot-${s.id}`} key={s.id} href={`/jadwal/sesi/${s.id}`} className={cx("block scroll-mt-20 rounded-lg border border-l-4 p-2 text-xs hover:border-indigo-300 target:ring-2 target:ring-indigo-400", SLOT_KELAS[k].kartu, platformAksen(L.platformName(s.platform_id)).garis)}>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold">{fmtRange(s.mulai_at, s.selesai_at)}</span>
                        <span className="flex flex-wrap justify-end gap-1">{s.status === "berjalan" && <LiveBadge />}{s.campaign_id && <Badge tone="violet">kampanye</Badge>}<SlotChip kelas={k} /></span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-slate-600"><PlatformChip nama={L.platformName(s.platform_id)} /><IconLabel icon={Ikon.studio}>{L.studioName(s.studio_id)}</IconLabel></div>
                      <div className="mt-1 flex flex-wrap items-center gap-1"><Ikon.host className="h-3.5 w-3.5 text-slate-500" aria-label="Host" />{hosts.length ? hosts.map((a) => <Orang key={a.id} nama={L.userName(a.user_id)} />) : <span className="text-amber-800">host kosong</span>}{(s.butuh_host ?? 1) > 1 ? ` (${hosts.length}/${s.butuh_host})` : ""}</div>
                      {(s.butuh_op ?? 0) > 0 && <div className="mt-0.5 flex flex-wrap items-center gap-1"><Ikon.op className="h-3.5 w-3.5 text-slate-500" aria-label="OP" />{ops.length ? ops.map((a) => <Orang key={a.id} nama={L.userName(a.user_id)} />) : <span className="text-slate-500">OP belum ada (tidak wajib)</span>}</div>}
                      {perluKeputusan(k) && (
                        <div className="mt-1 text-[11px]">{s.keputusan_slot_kosong ? <>Keputusan: {KEPUTUSAN_SLOT[s.keputusan_slot_kosong as keyof typeof KEPUTUSAN_SLOT] ?? s.keputusan_slot_kosong}{s.keputusan_slot_kosong === "dikosongkan" && !s.disetujui_brand_oleh ? " (menunggu BA)" : ""}</> : <span className="font-medium text-rose-700">belum ada keputusan</span>}</div>
                      )}
                      {warn && <div className="mt-1 flex items-center gap-1 text-amber-700"><Ikon.peringatan className="h-3 w-3" />pelanggaran aturan perlu alasan</div>}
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
