import Link from "next/link";
import { fmtDate } from "@/lib/time";
import { Ikon } from "@/components/icons";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import {
  adsVsOrganic, campaignCompare, canSeeCost, change, checklistStats, costs, emptySlots, filterQuery, heatmap, loadRaw,
  operational, parseFilters, personStats, previousPeriod, sessionRows, slotRanking, slotStats, summarize, topProducts, trend, viewMode,
} from "@/lib/domain/analytics";
import { CHECKLIST_GROUPS } from "@/lib/domain/tracker";
import { Card, PageHeader, Stat, Table, Td, num, pct, rupiah, btn } from "@/components/ui";
import { BarList, Delta, Funnel, Heatmap, LineChart, Scatter, StackBar, shortNum } from "@/components/charts";
import { FilterBar } from "./_filters";
import { PersonView } from "./_person";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function DashboardPage({ searchParams }: { searchParams: SP }) {
  const u = await requireUser("dashboard");
  const f = parseFilters(await searchParams);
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
  const hm = heatmap(rows);
  const ranking = slotRanking(rows, L);
  const tr = trend(rows, L, f);
  const prods = topProducts(rows, raw);
  const people = [...personStats(raw, rows, f, avgAll).values()].sort((a, b) => b.gmv - a.gmv);
  const ops = operational(raw, rows, f);
  const empty = emptySlots(raw, rows, avgAll);
  const cost = costs(u, raw, rows);
  const cl = checklistStats(raw, rows);
  const ads = adsVsOrganic(rows);
  const camp = campaignCompare(rows, L);
  const campBiasa = camp.find((c) => !c.campaign_id);
  const campaigns = await all("campaigns");
  const drill = (extra: Record<string, string> = {}) => `/dashboard/sesi?${filterQuery(f, extra)}`;
  const itemLabel = new Map(CHECKLIST_GROUPS.flatMap((g) => g.items).map((i) => [i.key, i.label]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        desc={`Periode ${fmtDate(f.from)} – ${fmtDate(f.to)} · dibanding ${fmtDate(prevF.from)} – ${fmtDate(prevF.to)}. Hanya laporan terverifikasi.`}
        actions={
          <>
            <a className={btn.secondary} href={`/api/analytics/orang?${filterQuery(f)}`}>Ekspor Excel per orang</a>
            <a className={btn.secondary} href={`/api/analytics/sesi?${filterQuery(f)}`}>Ekspor Excel sesi</a>
          </>
        }
      />
      <FilterBar f={f} L={L} brandIds={u.brandIds} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<Ikon.gmv className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="GMV" value={rupiah(sum.gmv)} sub={<Delta value={change(sum.gmv, prev.gmv)} />} href={drill({ status: "verified" })} />
        <Stat icon={<Ikon.gmv className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="GMV per jam" value={rupiah(sum.gmv_jam)} sub={<Delta value={change(sum.gmv_jam, prev.gmv_jam)} />} href={drill({ status: "verified" })} />
        <Stat icon={<Ikon.keranjang className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Pesanan" value={num(sum.pesanan)} sub={<Delta value={change(sum.pesanan, prev.pesanan)} />} href={drill({ status: "verified" })} />
        <Stat icon={<Ikon.penonton className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Penonton" value={num(sum.views)} sub={<Delta value={change(sum.views, prev.views)} />} href={drill({ status: "verified" })} />
        <Stat label="GPM" value={rupiah(sum.gpm)} sub={<Delta value={change(sum.gpm, prev.gpm)} />} href={drill({ status: "verified" })} />
        <Stat label="Konversi" value={pct(sum.konversi, 2)} sub={<Delta value={change(sum.konversi, prev.konversi)} />} href={drill({ status: "verified" })} />
        <Stat label="AOV" value={rupiah(sum.aov)} sub={<Delta value={change(sum.aov, prev.aov)} />} href={drill({ status: "verified" })} />
        <Stat icon={<Ikon.jam className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Total jam live" value={num(sum.jam, 1)} sub={<Delta value={change(sum.jam, prev.jam)} />} href={drill({ status: "verified" })} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Jam teramai — rata-rata penonton per sesi (hari × jam mulai)">
          <Heatmap label="Rata-rata penonton" days={hm.days} hours={hm.hours} value={(d, h) => hm.get(d, h)?.avgViews ?? null} href={(d, h) => drill({ hari: String(d), jam: String(h), status: "verified" })} />
          <p className="mt-2 text-xs text-slate-500">Rata-rata peak tertinggi: {shortNum(Math.max(0, ...hm.days.flatMap((d) => hm.hours.map((h) => hm.get(d, h)?.avgPeak ?? 0))))}</p>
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
        <Card title="Tren GMV per hari per platform" className="xl:col-span-2">
          <LineChart labels={tr.dates.map((d) => d.slice(5))} series={tr.series.map((s) => ({ name: s.name, values: s.gmv }))} />
          <div className="mt-3 text-xs font-medium text-slate-600">Penonton</div>
          <LineChart height={130} labels={tr.dates.map((d) => d.slice(5))} series={tr.series.map((s) => ({ name: s.name, values: s.views }))} />
        </Card>
        <Card title="Corong">
          <Funnel steps={[{ label: "Penonton", value: sum.views }, { label: "Klik produk", value: sum.klik }, { label: "Add to cart", value: sum.atc }, { label: "Pesanan", value: sum.pesanan }]} />
          <p className="mt-2 text-xs text-slate-500">Add to cart wajib di Shopee; di platform lain bisa kosong.</p>
        </Card>
      </div>

      <Card title="Host dan OP" actions={<a className="text-xs text-indigo-700 hover:underline" href={`/api/analytics/orang?${filterQuery(f)}`}>Ekspor</a>}>
        <Table head={["Nama", "Peran", "Sesi", "Jam live", "GMV", "GMV/jam", "Indeks", "GPM", "Konversi", "Kehadiran", "Tepat waktu"]} empty={!people.length}>
          {people.map((p) => (
            <tr key={p.user_id}>
              <Td><Link prefetch={false} href={`/dashboard/orang/${p.user_id}?${filterQuery({ ...f, user: "" })}`} className="text-indigo-700 hover:underline">{p.nama}</Link></Td>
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
            </tr>
          ))}
        </Table>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat icon={<Ikon.jam className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Tepat waktu" value={pct(ops.tepat_waktu, 0)} href={drill()} />
        <Stat icon={<Ikon.approval className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Laporan lengkap (terverifikasi)" value={pct(ops.laporan_lengkap, 0)} sub={`${ops.laporan_terverifikasi} dari ${ops.sesi_selesai} sesi selesai`} href={drill({ status: "tanpa_laporan" })} />
        <Stat icon={<Ikon.kosong className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Slot tanpa host" value={`${empty.total} slot`} sub={`${num(empty.jam, 1)} jam · est. GMV hilang ${rupiah(empty.gmvHilang)}`} href={drill({ status: "kosong" })} />
        <Stat icon={<Ikon.dokumen className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Izin / sakit / libur disetujui" value={num(ops.izin)} />
        <Stat icon={<Ikon.ok className="h-3.5 w-3.5 text-indigo-500" aria-hidden />} label="Checklist lengkap" value={pct(cl.persen_lengkap, 0)} sub={`${cl.diisi} diisi dari ${cl.sesi} sesi`} href={drill({ status: "checklist" })} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Slot kosong per brand & platform" className="xl:col-span-2">
          <Table head={["Brand", "Platform", "Slot", "Jam", "Perkiraan GMV hilang"]} empty={!empty.perBrandPlatform.length}>
            {empty.perBrandPlatform.map((e) => (
              <tr key={`${e.brand}|${e.platform}`}>
                <Td><Link prefetch={false} href={drill({ brand: e.brand, platform: e.platform, status: "kosong" })} className="text-indigo-700 hover:underline">{L.brandName(e.brand)}</Link></Td>
                <Td>{L.platformName(e.platform)}</Td>
                <Td>{e.n}</Td>
                <Td>{num(e.jam, 1)}</Td>
                <Td>{rupiah(e.gmv)}</Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-slate-500">Perkiraan dari rata-rata GMV/jam slot yang sama. Slot kosong berulang di platform yang sama adalah sinyal untuk merekrut.</p>
        </Card>
        <Card title="Kendala checklist tersering">
          <BarList items={cl.kendala.map(([k, n]) => ({ label: itemLabel.get(k) ?? k, value: n }))} format={(n) => `${n}×`} />
        </Card>
      </div>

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
              label: c.campaign_id ? campaigns.find((x) => x.id === c.campaign_id)?.nama ?? "Kampanye" : "Hari biasa",
              value: c.gmv_jam ?? 0,
              sub: c.campaign_id && campBiasa?.gmv_jam && c.gmv_jam ? `${c.sesi} sesi · ${c.gmv_jam >= campBiasa.gmv_jam ? "+" : ""}${pct(c.gmv_jam / campBiasa.gmv_jam - 1, 0)} vs hari biasa` : `${c.sesi} sesi`,
            }))}
            format={(n) => rupiah(n)}
          />
        </Card>
      </div>

      {canSeeCost(u) && cost && (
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
      )}
    </div>
  );
}
