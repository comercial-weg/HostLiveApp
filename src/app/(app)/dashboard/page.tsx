import Link from "next/link";
import { fmtDate } from "@/lib/time";
import { Ikon } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import {
  adsVsOrganic, campaignCompare, canSeeCost, change, checklistStats, costs, dailyBreakdown, dataCompleteness, emptySlots, filterQuery, heatmap, loadRaw,
  operational, parseFilters, personStats, previousPeriod, sessionRows, slotRanking, slotStats, summarize, topProducts, trend, viewMode,
} from "@/lib/domain/analytics";
import { BREAKDOWN_METRIK, KPI_DEFS, KPI_KONVERSI, kpiDef, type KpiFormat } from "@/lib/domain/kpi";
import { CHECKLIST_GROUPS } from "@/lib/domain/tracker";
import { hasRole, isHostOrOp } from "@/lib/rbac";
import { Alert, Card, PageHeader, Stat, Table, Td, num, pct, rupiah, btn, cx } from "@/components/ui";
import { BarList, Delta, Funnel, Heatmap, LineChart, Scatter, StackBar, shortNum } from "@/components/charts";
import { FilterBar } from "./_filters";
import { AutoForm } from "@/components/auto-form";
import { PersonView } from "./_person";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;

const TABS = [
  ["ringkasan", "Ringkasan"],
  ["slot", "Jam dan slot"],
  ["orang", "Host dan OP"],
  ["kampanye", "Kampanye dan iklan"],
  ["biaya", "Biaya"],
] as const;

function fmtKpi(v: number | null | undefined, format: KpiFormat) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  switch (format) {
    case "rupiah": return rupiah(v);
    case "persen": return pct(v, 2);
    case "jam": return `${num(v, 1)} jam`;
    case "detik": return `${num(v, 0)} dtk`;
    default: return num(v);
  }
}

export default async function DashboardPage({ searchParams }: { searchParams: SP }) {
  const u = await requireUser("dashboard");
  const sp = await searchParams;
  const f = parseFilters(sp);
  if (viewMode(u) === "personal") {
    const raw = await loadRaw();
    return (
      <div>
        <PageHeader title="Performa saya" desc="Angka Anda dibandingkan periode sebelumnya dan median tim. Angka penjualan hanya dari laporan terverifikasi." />
        <FilterBar f={f} L={raw.L} brandIds={u.brandIds} showPeople={false} />
        <PersonView viewer={u} userId={u.id} f={f} />
      </div>
    );
  }

  const raw = await loadRaw();
  const L = raw.L;
  const avgAll = slotStats(raw);
  const rows = sessionRows(u, raw, f, avgAll);
  const prevF = previousPeriod(f);
  const prevRows = sessionRows(u, raw, prevF, avgAll);
  const sum = summarize(rows);
  const prev = summarize(prevRows);
  const lengkap = dataCompleteness(rows);
  const showCost = canSeeCost(u) && !isHostOrOp(u);
  const tabs = TABS.filter(([k]) => k !== "biaya" || showCost);
  const tabRaw = typeof sp.tab === "string" ? sp.tab : "";
  const tab = tabs.some(([k]) => k === tabRaw) ? tabRaw : "ringkasan";
  const metrikRaw = typeof sp.metrik === "string" ? sp.metrik : "";
  const metrik = (BREAKDOWN_METRIK as readonly string[]).includes(metrikRaw) ? metrikRaw : "gmv";
  const drill = (extra: Record<string, string> = {}) => `/dashboard/sesi?${filterQuery(f, extra)}`;
  const tabHref = (t: string, extra: Record<string, string> = {}) => `/dashboard?${filterQuery(f, { tab: t, ...extra })}`;
  const sv = sum as unknown as Record<string, number | null>;
  const pv = prev as unknown as Record<string, number | null>;
  const kpiStat = (key: string, icon?: React.ReactNode) => {
    const d = kpiDef(key)!;
    const poin = d.format === "persen";
    const delta = poin ? (sv[key] !== null && pv[key] !== null ? (sv[key]! - pv[key]!) : null) : change(sv[key], pv[key]);
    return (
      <div key={key} title={d.def}>
        <Stat icon={icon} label={d.label} value={fmtKpi(sv[key], d.format)} sub={<Delta value={delta} poin={poin} />} href={drill({ status: "verified" })} />
      </div>
    );
  };
  const canImport = hasRole(u, "super_admin", "koordinator", "manager");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        desc={`Periode ${fmtDate(f.from)} – ${fmtDate(f.to)} · dibanding ${fmtDate(prevF.from)} – ${fmtDate(prevF.to)}. Hanya laporan terverifikasi.`}
        actions={
          <>
            {canImport && <Link prefetch={false} className={btn.secondary} href="/dashboard/impor">Impor Seller Center</Link>}
            <a className={btn.secondary} href={`/api/analytics/orang?${filterQuery(f)}`}>Ekspor per orang</a>
            <a className={btn.secondary} href={`/api/analytics/sesi?${filterQuery(f)}`}>Ekspor sesi</a>
          </>
        }
      />
      <FilterBar f={f} L={L} brandIds={u.brandIds} extra={tab !== "ringkasan" ? { tab } : {}} />

      {lengkap.selesai > 0 && lengkap.terverifikasi < lengkap.selesai && (
        <Alert tone={lengkap.terverifikasi === 0 ? "amber" : "blue"}>
          {lengkap.terverifikasi === 0
            ? `${lengkap.selesai} sesi selesai, belum ada laporan terverifikasi. Angka penjualan di bawah belum bisa dihitung (bukan nol).`
            : `Data belum lengkap: ${lengkap.selesai - lengkap.terverifikasi} dari ${lengkap.selesai} sesi selesai belum punya laporan terverifikasi dan tidak dihitung di sini.`}
          {lengkap.menunggu > 0 && ` ${lengkap.menunggu} laporan menunggu verifikasi.`}{" "}
          <span className="mt-2 flex flex-wrap gap-2">
            <Link prefetch={false} href="/tracker" className={btn.small}>Buka Verifikasi</Link>
            {canImport && <Link prefetch={false} href="/dashboard/impor" className={btn.small}>Impor dari Seller Center</Link>}
          </span>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpiStat("gmv", <Ikon.gmv className="h-3.5 w-3.5 text-link" aria-hidden />)}
        {kpiStat("gmv_jam", <Ikon.gmv className="h-3.5 w-3.5 text-link" aria-hidden />)}
        {kpiStat("jam", <Ikon.jam className="h-3.5 w-3.5 text-link" aria-hidden />)}
        {kpiStat("konversi", <Ikon.keranjang className="h-3.5 w-3.5 text-link" aria-hidden />)}
      </div>

      <nav className="no-print no-scrollbar -mx-4 flex gap-1 overflow-x-auto border-b border-slate-200 px-4 sm:mx-0 sm:px-0" aria-label="Tab dashboard">
        {tabs.map(([k, label]) => (
          <Link key={k} prefetch={false} href={tabHref(k)} aria-current={tab === k ? "page" : undefined} className={cx("inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm lg:min-h-9", tab === k ? "border-primary font-semibold text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {label}
          </Link>
        ))}
      </nav>

      {tab === "ringkasan" && <Ringkasan />}
      {tab === "slot" && <Slot />}
      {tab === "orang" && <Orang />}
      {tab === "kampanye" && <Kampanye />}
      {tab === "biaya" && showCost && <Biaya />}
    </div>
  );

  function Ringkasan() {
    const bd = dailyBreakdown(rows, L, f, metrik);
    const md = kpiDef(metrik)!;
    const tr = trend(rows, L, f);
    const tanpa = bd.lengkap.filter((x) => x.selesai > x.terverifikasi).length;
    return (
      <div className="space-y-4">
        <Card title="Semua KPI" actions={<span className="text-xs text-slate-400">Arahkan kursor/ketuk lama untuk definisi</span>}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
            {[...KPI_DEFS, KPI_KONVERSI].map((d) => kpiStat(d.key))}
          </div>
        </Card>
        <div className="grid gap-4 xl:grid-cols-3">
          <Card
            title={`Breakdown per hari — ${md.label}`}
            className="xl:col-span-2"
            actions={
              <AutoForm action="/dashboard" className="no-print">
                {Object.entries({ ...f, tab: "ringkasan" }).filter(([, v]) => v).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(v)} />)}
                <select name="metrik" defaultValue={metrik} className="min-h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm lg:min-h-8 lg:text-xs" aria-label="Metrik grafik">
                  {BREAKDOWN_METRIK.map((k) => <option key={k} value={k}>{kpiDef(k)?.label ?? k}</option>)}
                </select>
                <noscript><button className="ml-1 rounded-lg border border-slate-300 px-2 py-1 text-xs">Ganti</button></noscript>
              </AutoForm>
            }
          >
            <LineChart labels={bd.dates.map((d) => d.slice(5))} series={bd.series} format={(n) => (md.format === "persen" ? `${num(n * 100, 1)}%` : shortNum(n))} />
            {tanpa > 0 && <p className="mt-2 text-xs text-amber-700">{tanpa} hari punya sesi selesai tanpa laporan terverifikasi; titik hari itu belum lengkap, bukan berarti nol.</p>}
          </Card>
          <Card title="Corong">
            <Funnel steps={[{ label: "Penonton", value: sum.views }, { label: "Klik produk", value: sum.klik }, { label: "Add to cart", value: sum.atc }, { label: "Pesanan", value: sum.pesanan }]} />
            <p className="mt-2 text-xs text-slate-500">Add to cart wajib di Shopee; di platform lain bisa kosong.</p>
          </Card>
        </div>
        <Card title="Tren GMV dan penonton per hari per platform">
          <LineChart labels={tr.dates.map((d) => d.slice(5))} series={tr.series.map((s) => ({ name: s.name, values: s.gmv }))} />
          <div className="mt-3 text-xs font-medium text-slate-600">Penonton</div>
          <LineChart height={130} labels={tr.dates.map((d) => d.slice(5))} series={tr.series.map((s) => ({ name: s.name, values: s.views }))} />
        </Card>
      </div>
    );
  }

  function Slot() {
    const hm = heatmap(rows);
    const ranking = slotRanking(rows, L);
    const empty = emptySlots(raw, rows, avgAll);
    return (
      <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Jam teramai — rata-rata penonton per sesi (hari × jam mulai)">
          <Heatmap label="Rata-rata penonton" days={hm.days} hours={hm.hours} value={(d, h) => hm.get(d, h)?.avgViews ?? null} href={(d, h) => drill({ hari: String(d), jam: String(h), status: "verified" })} />
          <p className="mt-2 text-xs text-slate-500">Rata-rata peak tertinggi: {shortNum(Math.max(0, ...hm.days.flatMap((d) => hm.hours.map((h) => hm.get(d, h)?.avgPeak ?? 0))))}</p>
        </Card>
        <Card title="Heatmap sesi per jam — total GMV (hari × jam mulai)">
          <Heatmap label="Total GMV" days={hm.days} hours={hm.hours} value={(d, h) => hm.get(d, h)?.gmv ?? null} href={(d, h) => drill({ hari: String(d), jam: String(h), status: "verified" })} />
          <p className="mt-2 text-xs text-slate-500">Makin gelap makin besar GMV-nya: jam live yang paling menghasilkan.</p>
        </Card>
        <Card title="Jam GMV terbesar — GMV per jam (hari × jam mulai)">
          <Heatmap label="GMV per jam" days={hm.days} hours={hm.hours} value={(d, h) => hm.get(d, h)?.gmvJam ?? null} href={(d, h) => drill({ hari: String(d), jam: String(h), status: "verified" })} />
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Peringkat slot (GMV/jam)">
          <BarList items={ranking.slice(0, 10).map((r) => ({ label: r.label, value: r.gmv_jam ?? 0, href: drill({ brand: r.brand, platform: r.platform, jam: String(r.hour), status: "verified" }), sub: `${r.n} sesi · konversi ${pct(r.konversi, 2)}` }))} format={(n) => rupiah(n)} />
        </Card>
        <Card title="Efisiensi slot: penonton/jam vs konversi" className="xl:col-span-2">
          <Scatter xLabel="Penonton per jam" yLabel="Konversi" points={ranking.filter((r) => r.views_jam !== null && r.konversi !== null).map((r) => ({ x: r.views_jam!, y: r.konversi!, label: `${r.label}: ${num(r.views_jam)} penonton/jam, konversi ${pct(r.konversi, 2)}` }))} />
          <p className="text-xs text-slate-500">Kanan-bawah: ramai tapi jarang beli. Kiri-atas: sepi tapi konversi tinggi.</p>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Slot kosong per brand & platform" className="xl:col-span-2">
          <Table head={["Brand", "Platform", "Slot", "Jam", "Perkiraan GMV hilang"]} empty={!empty.perBrandPlatform.length}>
            {empty.perBrandPlatform.map((e) => (
              <tr key={`${e.brand}|${e.platform}`}>
                <Td><Link prefetch={false} href={drill({ brand: e.brand, platform: e.platform, status: "kosong" })} className="text-link hover:underline">{L.brandName(e.brand)}</Link></Td>
                <Td>{L.platformName(e.platform)}</Td>
                <Td>{e.n}</Td>
                <Td>{num(e.jam, 1)}</Td>
                <Td>{rupiah(e.gmv)}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-slate-500">Perkiraan dari rata-rata GMV/jam slot yang sama. Slot kosong berulang di platform yang sama adalah sinyal untuk merekrut.</p>
        </Card>
      </div>
      </div>
    );
  }

  function Orang() {
    const people = [...personStats(raw, rows, f, avgAll).values()].sort((a, b) => b.gmv - a.gmv);
    const hosts = people.filter((p) => p.peran === "host");
    const ops = operational(raw, rows, f);
    const cl = checklistStats(raw, rows);
    const itemLabel = new Map(CHECKLIST_GROUPS.flatMap((g) => g.items).map((i) => [i.key, i.label]));
    return (
      <div className="space-y-4">
        <Card title="Host leaderboard (periode ini)" actions={<Link prefetch={false} className="text-xs text-link hover:underline" href="/leaderboard">Leaderboard bulanan →</Link>}>
          <div className="space-y-2 sm:hidden">
            {hosts.length === 0 && <p className="py-4 text-center text-sm text-slate-400">Belum ada data</p>}
            {hosts.map((p, i) => (
              <Link key={p.user_id} prefetch={false} href={`/dashboard/orang/${p.user_id}?${filterQuery({ ...f, user: "" })}`} className="block rounded-xl border border-slate-200 p-3">
                <div className="flex items-baseline justify-between"><span className="font-semibold">{i + 1}. {p.nama}</span><span className="tabular-nums">{rupiah(p.gmv)}</span></div>
                <div className="mt-1 grid grid-cols-3 gap-1 text-xs text-slate-600">
                  <span>{p.sesi} sesi</span><span>GMV/sesi {rupiah(p.gmv_sesi)}</span><span>ATV {rupiah(p.aov)}</span>
                  <span>CO {pct(p.co_rate, 1)}</span><span>CTR {pct(p.ctr, 1)}</span><span>{num(p.jam_live, 1)} jam</span>
                </div>
              </Link>
            ))}
          </div>
          <div className="hidden sm:block">
            <Table head={["#", "Host", "Sesi", "GMV", "GMV/sesi", "CO Rate", "CTR", "ATV", "Jam live", "GMV/jam", "Indeks"]} empty={!hosts.length}>
              {hosts.map((p, i) => (
                <tr key={p.user_id}>
                  <Td className="font-semibold">{i + 1}</Td>
                  <Td><Link prefetch={false} href={`/dashboard/orang/${p.user_id}?${filterQuery({ ...f, user: "" })}`} className="text-link hover:underline">{p.nama}</Link></Td>
                  <Td><Link prefetch={false} href={drill({ user: p.user_id })} className="hover:underline">{p.sesi}</Link></Td>
                  <Td className="tabular-nums">{rupiah(p.gmv)}</Td>
                  <Td className="tabular-nums">{rupiah(p.gmv_sesi)}</Td>
                  <Td className="tabular-nums">{pct(p.co_rate, 2)}</Td>
                  <Td className="tabular-nums">{pct(p.ctr, 2)}</Td>
                  <Td className="tabular-nums">{rupiah(p.aov)}</Td>
                  <Td className="tabular-nums">{num(p.jam_live, 1)}</Td>
                  <Td className="tabular-nums">{rupiah(p.gmv_jam)}</Td>
                  <Td className="tabular-nums">{num(p.idx_gmv_jam, 0)}</Td>
                </tr>
              ))}
            </Table>
          </div>
          <p className="mt-2 text-xs text-slate-500">Nama host diambil dari jadwal (brand + platform + tanggal + jam sesi); perubahan host/jam lewat edit jadwal ikut mengoreksi atribusi. GMV sesi yang tidak punya host di jadwal tidak masuk ke host mana pun. GMV/sesi dan ATV dari sesi berlaporan terverifikasi.</p>
        </Card>

        <Card title="Host dan OP: performa dan kedisiplinan" actions={<a className="text-xs text-link hover:underline" href={`/api/analytics/orang?${filterQuery(f)}`}>Ekspor</a>}>
          <Table head={["Nama", "Peran", "Sesi", "Jam live", "GMV", "GMV/jam", "Indeks", "GPM", "Konversi", "Kehadiran", "Tepat waktu", "Laporan"]} empty={!people.length}>
            {people.map((p) => (
              <tr key={p.user_id}>
                <Td><Link prefetch={false} href={`/dashboard/orang/${p.user_id}?${filterQuery({ ...f, user: "" })}`} className="text-link hover:underline">{p.nama}</Link></Td>
                <Td>{p.peran.toUpperCase()}</Td>
                <Td><Link prefetch={false} href={drill({ user: p.user_id })} className="hover:underline">{p.sesi}</Link></Td>
                <Td className="tabular-nums">{num(p.jam_live, 1)}</Td>
                <Td className="tabular-nums">{rupiah(p.gmv)}</Td>
                <Td className="tabular-nums">{rupiah(p.gmv_jam)}</Td>
                <Td className="tabular-nums">{num(p.idx_gmv_jam, 0)}</Td>
                <Td className="tabular-nums">{rupiah(p.gpm)}</Td>
                <Td className="tabular-nums">{pct(p.konversi, 2)}</Td>
                <Td className="tabular-nums">{pct(p.kehadiran, 0)}</Td>
                <Td className="tabular-nums">{pct(p.ketepatan, 0)}</Td>
                <Td className="tabular-nums">{pct(p.laporan_lengkap, 0)}</Td>
              </tr>
            ))}
          </Table>
        </Card>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={<Ikon.jam className="h-3.5 w-3.5 text-link" aria-hidden />} label="Tepat waktu" value={pct(ops.tepat_waktu, 0)} href={drill()} />
          <Stat icon={<Ikon.approval className="h-3.5 w-3.5 text-link" aria-hidden />} label="Laporan lengkap (terverifikasi)" value={pct(ops.laporan_lengkap, 0)} sub={`${ops.laporan_terverifikasi} dari ${ops.sesi_selesai} sesi selesai`} href={drill({ status: "tanpa_laporan" })} />
          <Stat icon={<Ikon.dokumen className="h-3.5 w-3.5 text-link" aria-hidden />} label="Izin / sakit / libur disetujui" value={num(ops.izin)} />
          <Stat icon={<Ikon.ok className="h-3.5 w-3.5 text-link" aria-hidden />} label="Serah terima lengkap" value={pct(cl.persen_lengkap, 0)} sub={`${cl.diisi} diisi dari ${cl.sesi} sesi`} href={drill({ status: "checklist" })} />
        </div>
      <div className="grid gap-4">
        <Card title="Kendala checklist tersering">
          <BarList items={cl.kendala.map(([k, n]) => ({ label: itemLabel.get(k) ?? k, value: n }))} format={(n) => `${n}×`} />
        </Card>
      </div>

      </div>
    );
  }

  function Kampanye() {
    const prods = topProducts(rows, raw);
    const ads = adsVsOrganic(rows);
    const camp = campaignCompare(rows, L);
    const campBiasa = camp.find((c) => !c.campaign_id);
    return (
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Produk terlaris">
          <Table head={["Produk", "Qty", "GMV", "Host teratas"]} empty={!prods.length}>
            {prods.map((p) => (
              <tr key={p.id}>
                <Td>{p.nama}<div className="text-xs text-slate-400">{p.brand}{p.sku ? ` · ${p.sku}` : ""}</div></Td>
                <Td className="tabular-nums">{num(p.qty)}</Td>
                <Td className="tabular-nums">{rupiah(p.gmv)}</Td>
                <Td className="text-xs">{p.topHost}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Iklan vs organik">
          <StackBar parts={[{ label: "GMV sesi beriklan", value: ads.iklan.gmv }, { label: "GMV organik", value: ads.organik.gmv }]} />
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <div><dt className="text-xs text-slate-500">Sesi beriklan</dt><dd>{ads.iklan.sesi}</dd></div>
            <div><dt className="text-xs text-slate-500">Biaya iklan</dt><dd>{rupiah(ads.iklan.biaya)}</dd></div>
            <div><dt className="text-xs text-slate-500">ROAS</dt><dd>{num(ads.roas, 2)}×</dd></div>
            <div><dt className="text-xs text-slate-500">Sesi organik</dt><dd>{ads.organik.sesi}</dd></div>
          </dl>
        </Card>
        <Card title="Kampanye vs hari biasa (GMV/jam)">
          <BarList
            items={camp.map((c) => ({
              label: c.campaign_id ? raw.campaigns.find((x) => x.id === c.campaign_id)?.nama ?? "Kampanye" : "Hari biasa",
              value: c.gmv_jam ?? 0,
              sub: c.campaign_id && campBiasa?.gmv_jam && c.gmv_jam ? `${c.sesi} sesi · ${c.gmv_jam >= campBiasa.gmv_jam ? "+" : ""}${pct(c.gmv_jam / campBiasa.gmv_jam - 1, 0)} vs hari biasa` : `${c.sesi} sesi`,
            }))}
            format={(n) => rupiah(n)}
          />
        </Card>
      </div>

    );
  }

  function Biaya() {
    const cost = costs(u, raw, rows);
    if (!cost) return <Card><p className="py-4 text-center text-sm text-slate-400">Belum ada data biaya.</p></Card>;
    return (
        <Card title="Biaya live dibanding GMV">
          <Table head={["Brand", "Biaya fee (item bayar)", "GMV", "Biaya per Rp1 GMV"]} empty={!cost.list.length}>
            {cost.list.map((c) => (
              <tr key={c.brand}>
                <Td>{c.nama}</Td>
                <Td className="tabular-nums">{rupiah(c.fee)}</Td>
                <Td className="tabular-nums">{rupiah(c.gmv)}</Td>
                <Td className="tabular-nums">{c.rasio === null ? "-" : `Rp${num(c.rasio, 3)}`}</Td>
              </tr>
            ))}
            <tr className="font-semibold">
              <Td>Total</Td>
              <Td className="tabular-nums">{rupiah(cost.fee)}</Td>
              <Td className="tabular-nums">{rupiah(cost.gmv)}</Td>
              <Td className="tabular-nums">{cost.rasio === null ? "-" : `Rp${num(cost.rasio, 3)}`}</Td>
            </tr>
          </Table>
          <p className="mt-2 text-xs text-slate-500">Dari item pembayaran yang terkait sesi di periode ini (fee freelance dan lembur). Tidak tampil untuk host dan OP.</p>
        </Card>
    );
  }
}
