import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { can, canSeeBrand, hasRole, ownOnly } from "@/lib/rbac";
import { loadLookups, scopeByBrand, sessionMinutes } from "@/lib/domain/common";
import { KEPUTUSAN_SLOT, findWeek, isActiveAssignment, sessionRowsForDate, weekIssues } from "@/lib/domain/schedule";
import { buildGrid } from "@/lib/domain/schedule-grid";
import { SKEMA } from "@/lib/domain/skema";
import { GridLegend, JadwalGrid } from "./_grid";
import { HostPanel, type PanelHost } from "./_calendar";
import { getSettings } from "@/lib/settings";
import { PrintButton } from "./_print";
import { addDays, fmtDate, fmtDateTime, fmtRange, mondayOf, namaHari, todayWib, wibParts } from "@/lib/time";
import { Alert, Badge, Card, Field, PageHeader, StatusBadge, btn, input, cx, chip, chipRow } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { SLOT_KELAS, perluKeputusan, type SlotKelas } from "@/lib/domain/slot";
import { Ikon, IconLabel, LiveBadge, Orang, PlatformChip, SlotChip, platformAksen } from "@/components/icons";
import { addSessionAction, applySchemeAction, approveEmptyManyAction, decisionManyAction, generateAction, weekAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function JadwalPage({ searchParams }: { searchParams: Promise<{ brand?: string; minggu?: string; platform?: string; peran?: string; cari?: string; hari?: string; tampil?: string }> }) {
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
  const peran = (sp.peran === "host" || sp.peran === "op" ? sp.peran : "") as "" | "host" | "op";
  const cari = (sp.cari ?? "").trim().slice(0, 60);
  // HP (poin 21 / Brief F6): bawaan tampilan per hari; "tabel" = tabel minggu penuh.
  const tampil = sp.tampil === "tabel" ? "tabel" : "hari";
  const q = (b: string, m: string, p = platformId) => `/jadwal?brand=${b}&minggu=${m}${p ? `&platform=${p}` : ""}`;

  const header = (
    <PageHeader
      title="Susun & Approval Jadwal"
      desc={`${L.brandName(brandId)} · ${fmtDate(monday)} – ${fmtDate(addDays(monday, 6))}`}
      actions={
        <span className="no-print contents">
          <Link prefetch={false} className={btn.secondary} href={q(brandId, addDays(monday, -7))} aria-label="Minggu sebelumnya">←</Link>
          <Link prefetch={false} className={btn.secondary} href={q(brandId, mondayOf(todayWib()))}>Minggu ini</Link>
          <Link prefetch={false} className={btn.secondary} href={q(brandId, addDays(monday, 7))} aria-label="Minggu berikutnya">→</Link>
        </span>
      }
    />
  );
  const pill = chip;
  const brandTabs = (
    <div className={cx("no-print mb-4 items-center", chipRow)}>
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

  const [sessionsAll, assignments, issues, campaigns, templates] = await Promise.all([
    all("live_sessions"), all("session_assignments"), weekIssues(week.id), all("campaigns"), all("slot_templates"),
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
  const todayInWeek = days.includes(todayWib()) ? todayWib() : monday;
  const hariSel = sp.hari && days.includes(sp.hari) ? sp.hari : todayInWeek;
  const qm = (extra: Record<string, string>) => {
    const u2 = new URLSearchParams({ brand: brandId, minggu: monday, ...(platformId ? { platform: platformId } : {}), ...(peran ? { peran } : {}), ...(cari ? { cari } : {}), hari: hariSel, tampil, ...extra });
    return `/jadwal?${u2.toString()}`;
  };
  // Panel host (Brief UI/UX F6): jam terpakai minggu ini, batas, dan status kosong/sibuk/izin.
  let panelHosts: PanelHost[] = [];
  if (editable) {
    const [settings, leaves] = await Promise.all([getSettings(), all("leave_requests")]);
    const sMapAll = new Map(sessionsAll.map((s) => [s.id, s]));
    const weekEnd = addDays(monday, 6);
    panelHosts = L.users
      .filter((x) => x.status === "aktif" && L.rolesOf(x.id).some((r) => r.startsWith("host_")) && L.schedulableBrandsOf(x.id).includes(brandId))
      .map((x) => {
        const p = L.profile.get(x.id);
        const sk = p?.status_kerja === "inhouse" ? "inhouse" : "freelance";
        const jam = assignments
          .filter((a) => a.user_id === x.id && isActiveAssignment(a))
          .map((a) => sMapAll.get(a.session_id))
          .filter((ss) => ss && ss.status !== "batal" && ss.tanggal >= monday && ss.tanggal <= weekEnd)
          .reduce((t, ss) => t + sessionMinutes(ss!) / 60, 0);
        const batas = p?.batas_jam_mingguan || Number(sk === "inhouse" ? settings.batas_jam_inhouse_mingguan : settings.batas_jam_freelance_mingguan);
        const lv = leaves.find((l) => l.user_id === x.id && l.status === "disetujui" && !l.assignment_id && l.tgl_mulai <= weekEnd && (l.tgl_selesai || l.tgl_mulai) >= monday);
        const ket: PanelHost["ket"] = lv ? "izin" : jam >= batas ? "sibuk" : "kosong";
        return { id: x.id, nama: L.userName(x.id), status_kerja: sk, jam, batas, ket, izinText: lv ? `Izin ${fmtDate(lv.tgl_mulai)}–${fmtDate(lv.tgl_selesai || lv.tgl_mulai)}` : undefined };
      })
      .sort((a, b) => ["kosong", "sibuk", "izin"].indexOf(a.ket) - ["kosong", "sibuk", "izin"].indexOf(b.ket) || a.jam - b.jam);
  }
  const grid = buildGrid({ L, monday, today: todayWib(), sessions, allSessions: sessionsAll, assignments, campaigns, cari, publishedAt: week.status === "terbit" ? week.published_at : "" });
  const kosongList = grid.slots.filter((x) => perluKeputusan(x.kelas));
  const nowIso = new Date().toISOString();
  const terdekat = kosongList.find((x) => x.session.selesai_at >= nowIso);
  const skemaHari = days.map((date) => {
    const r = sessionRowsForDate(brandId, date, templates, campaigns);
    const sk = SKEMA[r.skema] ?? SKEMA.lainnya;
    return { date, label: r.skema === "reguler" ? (r.ev ? `Reguler (${r.ev.camp.nama}, tanpa template event)` : "Reguler") : `${sk.label}${r.ev && r.ev.hariKe ? ` hari ke-${r.ev.hariKe}` : ""}`, jumlah: r.rows.length };
  });

  return (
    <div>
      {header}
      {brandTabs}
      <div className="no-print mb-4 grid gap-3 md:grid-cols-[1fr_auto]">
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

      <nav className="no-print mb-3 grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-sm md:hidden" aria-label="Tampilan jadwal">
        {([["hari", "Per hari"], ["tabel", "Tabel minggu"]] as const).map(([k, label]) => (
          <Link key={k} prefetch={false} href={qm({ tampil: k })} aria-current={tampil === k ? "page" : undefined} className={cx("flex min-h-10 items-center justify-center rounded-lg font-medium", tampil === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}>{label}</Link>
        ))}
      </nav>

      <Card
        className={cx("mb-4", tampil !== "tabel" && "max-md:hidden")}
        title={<IconLabel icon={Ikon.jadwal}>Tabel jadwal keseluruhan · {L.brandName(brandId)}</IconLabel>}
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            {week.status === "terbit"
              ? <Badge tone="green" wrap>Terbit · terlihat host/OP{grid.ringkas.baru ? ` · ${grid.ringkas.baru} slot berubah sejak terbit` : ""}</Badge>
              : <Badge tone="amber" wrap>Draf · belum terlihat host/OP</Badge>}
            <a className={btn.secondary} href={`/api/schedule/grid?week=${week.id}${platformId ? `&platform=${platformId}` : ""}`}>Excel</a>
            <a className={btn.secondary} href={`/api/schedule/grid?week=${week.id}&format=pdf${platformId ? `&platform=${platformId}` : ""}`}>PDF</a>
            <PrintButton />
          </div>
        }
      >
        <form method="get" action="/jadwal" className="no-print mb-3 flex flex-wrap items-end gap-2 text-sm">
          <input type="hidden" name="brand" value={brandId} />
          <input type="hidden" name="minggu" value={monday} />
          {platformId && <input type="hidden" name="platform" value={platformId} />}
          <Field label="Peran">
            <select name="peran" defaultValue={peran} className={input + " w-auto py-1"}>
              <option value="">HOST + OP</option>
              <option value="host">HOST saja</option>
              <option value="op">OP saja</option>
            </select>
          </Field>
          <Field label="Cari nama">
            <input name="cari" defaultValue={cari} placeholder="mis. Fatima" className={input + " w-44 py-1"} />
          </Field>
          <button className={btn.secondary}>Terapkan</button>
          {(peran || cari) && <Link prefetch={false} className="px-1 py-2 text-xs text-slate-500 underline" href={q(brandId, monday)}>Hapus filter</Link>}
          {cari && <span className="py-2 text-xs text-slate-600"><b>{grid.ringkas.cocok}</b> slot berisi &quot;{cari}&quot; minggu ini (disorot kuning)</span>}
        </form>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 p-2">
            <div className="text-[11px] uppercase tracking-wide text-slate-500">Slot terisi host</div>
            <div className="text-lg font-semibold">{grid.ringkas.terisi}<span className="text-sm font-normal text-slate-400"> / {grid.ringkas.total}</span></div>
            <div className="text-[11px] text-slate-500">{grid.ringkas.tanpa_op} di antaranya tanpa OP (normal)</div>
          </div>
          <a href={kosongList[0] ? `#sel-${kosongList[0].session.id}` : undefined} className={cx("rounded-lg border p-2", grid.ringkas.kosong ? "border-rose-300 bg-rose-50" : "border-slate-200")}>
            <div className="text-[11px] uppercase tracking-wide text-slate-500">Kosong total (alert)</div>
            <div className={cx("text-lg font-semibold", grid.ringkas.kosong ? "text-rose-700" : "")}>{grid.ringkas.kosong}</div>
            <div className="text-[11px] text-slate-500">host dan OP sama-sama kosong</div>
          </a>
          <div className={cx("rounded-lg border p-2", grid.ringkas.tanpa_host ? "border-amber-300 bg-amber-50" : "border-slate-200")}>
            <div className="text-[11px] uppercase tracking-wide text-slate-500">Host kosong, OP ada</div>
            <div className="text-lg font-semibold">{grid.ringkas.tanpa_host}</div>
            <div className="text-[11px] text-slate-500">{grid.ringkas.bentrok ? <span className="font-medium text-rose-700">{grid.ringkas.bentrok} slot bentrok jadwal</span> : "tidak ada bentrok jadwal"}</div>
          </div>
          <div className="rounded-lg border border-slate-200 p-2">
            <div className="text-[11px] uppercase tracking-wide text-slate-500">Slot kosong terdekat</div>
            {terdekat ? (
              <a href={`#sel-${terdekat.session.id}`} className="block text-sm font-semibold text-link hover:underline">
                {namaHari(new Date(terdekat.session.tanggal + "T00:00:00Z").getUTCDay())} {fmtDate(terdekat.session.tanggal)} · {fmtRange(terdekat.session.mulai_at, terdekat.session.selesai_at)}
                <span className="block text-[11px] font-normal text-slate-500">{L.platformName(terdekat.session.platform_id)}</span>
              </a>
            ) : <div className="text-sm text-slate-500">Tidak ada</div>}
          </div>
        </div>
        {kosongList.length > 0 && (
          <details className="no-print mb-3 text-xs" open={kosongList.length <= 8}>
            <summary className="cursor-pointer text-slate-600">Daftar slot belum ada host ({kosongList.length}) · klik untuk lompat ke selnya</summary>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {kosongList.map((x) => (
                <a key={x.session.id} href={`#sel-${x.session.id}`} className={cx("rounded-full px-2 py-0.5 ring-1 hover:underline", x.kelas === "kosong" ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-amber-50 text-amber-900 ring-amber-200")}>
                  {fmtDate(x.session.tanggal).replace(/ \d{4}$/, "")} {fmtRange(x.session.mulai_at, x.session.selesai_at)} · {L.platformName(x.session.platform_id)}
                </a>
              ))}
            </div>
          </details>
        )}

        <div className={cx(editable && panelHosts.length > 0 && "lg:grid lg:grid-cols-[230px_minmax(0,1fr)] lg:items-start lg:gap-3")}>
          {editable && panelHosts.length > 0 && <div className="mb-3 hidden md:block lg:sticky lg:top-4 lg:mb-0"><HostPanel hosts={panelHosts} /></div>}
          <JadwalGrid grid={grid} peran={peran} cari={cari} editable={editable} />
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <GridLegend />
          <span className="text-[11px] text-slate-400">Klik sel untuk detail slot, menugaskan, atau mengganti host/OP. Geser ke samping di layar kecil.</span>
        </div>

        {editable && (
          <details className="no-print mt-3 rounded-lg border border-slate-200 p-2 text-sm">
            <summary className="cursor-pointer font-medium text-slate-700">Skema sesi per tanggal (reguler / Payday / Twindate)</summary>
            <p className="mt-1 text-xs text-slate-500">
              Skema diambil dari <Link prefetch={false} className="underline" href="/master/slot-templates">Template slot</Link> brand ini dan tanggal di <Link prefetch={false} className="underline" href="/master/campaigns">Kalender kampanye</Link>.
              &quot;Susun ulang&quot; menambah slot sesuai skema, membatalkan slot lain yang belum ada orangnya, dan tidak menyentuh slot yang sudah berisi orang.
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {skemaHari.map((d) => (
                <Form key={d.date} action={applySchemeAction} confirm={`Susun ulang slot ${fmtDate(d.date)} dari template skema ${d.label}?`} className="flex items-center justify-between gap-2 rounded border border-slate-100 p-2">
                  <input type="hidden" name="week_id" value={week.id} />
                  <input type="hidden" name="tanggal" value={d.date} />
                  <span className="text-xs"><b>{namaHari(new Date(d.date + "T00:00:00Z").getUTCDay())} {fmtDate(d.date).replace(/ \d{4}$/, "")}</b><br /><span className="text-slate-500">{d.label} · {d.jumlah} slot template</span></span>
                  <Submit kind="small">Susun ulang</Submit>
                </Form>
              ))}
            </div>
          </details>
        )}
      </Card>

      <h2 className={cx("no-print mb-2 mt-6 text-sm font-semibold text-slate-700", "max-md:hidden")}>Kartu slot per hari</h2>
      {/* HP: pilih hari lewat strip minggu, hanya kartu hari itu yang tampil. */}
      <nav className={cx("no-print sticky top-[65px] z-10 -mx-4 mb-3 grid grid-cols-7 gap-1 bg-[var(--bg)] px-4 py-2 md:hidden", tampil === "tabel" && "hidden")} aria-label="Pilih hari">
        {days.map((date) => {
          const perlu = sessions.filter((s) => s.tanggal === date && perluKeputusan(kelasOf(s.id))).length;
          const on = date === hariSel;
          return (
            <Link key={date} prefetch={false} href={qm({ hari: date })} aria-current={on ? "date" : undefined} className={cx("relative flex min-h-14 flex-col items-center justify-center rounded-xl text-xs ring-1", on ? "bg-primary text-on-primary ring-transparent" : "bg-white text-slate-700 ring-slate-200")}>
              <span>{hariLabel(date).slice(0, 3)}</span>
              <span className="text-base font-semibold">{Number(date.slice(8))}</span>
              {perlu > 0 && <span className={cx("absolute -right-1 -top-1 min-w-[18px] rounded-full px-1 text-center text-[10px] font-bold leading-[18px]", on ? "bg-white text-rose-700" : "bg-rose-600 text-white")} aria-label={`${perlu} slot belum ada host`}>{perlu}</span>}
            </Link>
          );
        })}
      </nav>
      <div className={cx("no-print grid gap-3 md:grid-cols-2 xl:grid-cols-4", tampil === "tabel" && "max-md:hidden")}>
        {days.map((date) => {
          const day = sessions.filter((s) => s.tanggal === date);
          return (
            <Card key={date} className={cx(date !== hariSel && "max-md:hidden")} title={<span>{hariLabel(date)} <span className="font-normal text-slate-500">{fmtDate(date)}</span></span>}>
              {!day.length && <div className="text-xs text-slate-400">Tidak ada slot</div>}
              <div className="space-y-2">
                {day.map((s) => {
                  const asg = asgBySession.get(s.id) ?? [];
                  const hosts = asg.filter((a) => a.peran === "host");
                  const ops = asg.filter((a) => a.peran === "op");
                  const warn = asg.some((a) => openViol.has(a.id));
                  const k = kelasOf(s.id);
                  return (
                    <Link prefetch={false} id={`slot-${s.id}`} key={s.id} href={`/jadwal/sesi/${s.id}`} className={cx("block scroll-mt-20 rounded-lg border border-l-4 p-2 text-xs hover:border-link/40 target:ring-2 target:ring-link", SLOT_KELAS[k].kartu, platformAksen(L.platformName(s.platform_id)).garis)}>
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold">{fmtRange(s.mulai_at, s.selesai_at)}{wibParts(s.selesai_at).date !== wibParts(s.mulai_at).date && wibParts(s.selesai_at).time !== "00:00" && <span className="ml-1 font-normal text-violet-700">(selesai dini hari berikutnya)</span>}</span>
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
        <Card title="Tambah slot di luar template" className="no-print mt-4">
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
