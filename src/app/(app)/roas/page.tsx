import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { canEditRoasCosts, canSeeRoas, computeRoas, defaultRoasFilter } from "@/lib/domain/roas";
import { hitungRoas, fmtRoas } from "@/lib/domain/roas-calc";
import { fmtDate } from "@/lib/time";
import { Alert, Card, LinkBtn, PageHeader, Table, Td, input, rupiah } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { RoasPanel } from "./panel";

export const dynamic = "force-dynamic";

/** Brief Fitur ROAS Live: GMV live dibanding biaya yang dicentang. */
export default async function RoasPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  if (!canSeeRoas(u)) redirect("/");
  const f = defaultRoasFilter(sp);
  const me = await find("users", u.id);
  const [r, brands, platforms, studios] = await Promise.all([computeRoas(u, f, me ?? undefined), all("brands"), all("platforms"), all("studios")]);
  const awal = (() => {
    try {
      const saved = JSON.parse(me?.roas_pilihan || "null");
      if (Array.isArray(saved)) return saved.filter((k) => r.items.some((i) => i.kode === k)) as string[];
    } catch {
      /* pakai kondisi awal */
    }
    return r.items.filter((i) => i.awal).map((i) => i.kode);
  })();
  const items = r.items.map(({ kode, label, nilai, rincian }) => ({ kode, label, nilai, rincian }));
  const visibleBrands = brands.filter((b) => u.brandIds === "all" || (u.brandIds as string[]).includes(b.id));
  return (
    <div className="space-y-4">
      <PageHeader
        title="ROAS live"
        desc={`${fmtDate(f.from)} – ${fmtDate(f.to)} · ${r.sesi} sesi${f.reguler ? " · tanpa Payday/Twindate" : ""}`}
        actions={canEditRoasCosts(u) ? <LinkBtn href="/roas/biaya">Isi biaya</LinkBtn> : undefined}
      />
      <AutoForm action="/roas" className="grid grid-cols-2 gap-2 text-sm sm:flex sm:flex-wrap sm:items-end">
        <label>Dari<input type="date" name="from" defaultValue={f.from} className={input} /></label>
        <label>Sampai<input type="date" name="to" defaultValue={f.to} className={input} /></label>
        <label>Brand<select name="brand" defaultValue={f.brand} className={input}><option value="">Semua brand</option>{visibleBrands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}</select></label>
        <label>Platform<select name="platform" defaultValue={f.platform} className={input}><option value="">Semua</option>{platforms.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select></label>
        <label>Studio<select name="studio" defaultValue={f.studio} className={input}><option value="">Semua studio</option>{studios.map((s) => <option key={s.id} value={s.id}>{s.nama}</option>)}</select></label>
        <label>Sesi<select name="sesi" defaultValue={f.reguler ? "reguler" : ""} className={input}><option value="">Semua sesi</option><option value="reguler">Tanpa Payday & Twindate</option></select></label>
      </AutoForm>

      <RoasPanel gmv={r.gmv} items={items} awal={awal} diskon={r.diskon} />

      {r.catatan.length > 0 && (
        <Alert tone="amber">
          <ul className="list-disc space-y-1 pl-4">{r.catatan.map((c) => <li key={c}>{c}</li>)}</ul>
        </Alert>
      )}

      {r.gajiPerOrang ? (
        <>
          <Card title="Gaji per host karyawan (rahasia)">
            <Table head={["Host", "Gaji sebulan", "Jam di cakupan", "Dihitung"]} empty={!r.gajiPerOrang.length}>
              {r.gajiPerOrang.map((g) => (
                <tr key={g.user_id}>
                  <Td className="font-medium">{g.nama}</Td>
                  <Td className="tabular-nums">{rupiah(g.gaji_bulanan)}</Td>
                  <Td className="tabular-nums">{(Math.round(g.jam * 10) / 10).toLocaleString("id-ID")}</Td>
                  <Td className="tabular-nums">{rupiah(g.nilai)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="ROAS per host (semua biaya orang itu)">
            <Table head={["Host", "GMV", "Biaya", "ROAS"]} empty={!r.perHost?.length}>
              {(r.perHost ?? []).map((h) => {
                const biaya = Object.entries(h.biaya).map(([kode, nilai]) => ({ kode, label: kode, nilai }));
                const x = hitungRoas(h.gmv, biaya, new Set(biaya.map((b) => b.kode)));
                return (
                  <tr key={h.user_id}>
                    <Td className="font-medium">{h.nama}</Td>
                    <Td className="tabular-nums">{rupiah(h.gmv)}</Td>
                    <Td className="tabular-nums">{rupiah(x.total)}</Td>
                    <Td className="tabular-nums font-semibold">{fmtRoas(x.roas)}</Td>
                  </tr>
                );
              })}
            </Table>
          </Card>
        </>
      ) : (
        <p className="text-xs text-slate-500">
          Gaji ditampilkan sebagai total gabungan. Rincian gaji per orang dan ROAS per host hanya untuk Finance, HR, dan pengguna yang diberi izin.
        </p>
      )}
      <p className="text-xs text-slate-500">
        Lembur adalah estimasi biaya dari absen (pengajuan dan pembayarannya tetap lewat Talenta). Sewa tempat dan harga alat tidak dihitung.
        {r.gajiPerOrang && <> <Link prefetch={false} className="text-link underline" href="/hr/gaji">Data gaji</Link></>}
      </p>
    </div>
  );
}
