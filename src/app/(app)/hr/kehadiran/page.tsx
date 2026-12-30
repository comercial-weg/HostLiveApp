import Link from "next/link";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { rekapKehadiran, workers } from "@/lib/domain/hr";
import { addDays, fmtDate, todayWib } from "@/lib/time";
import { Alert, Card, PageHeader, Table, Td, input, pct } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { HrTabs, requireHr } from "../_tabs";

export const dynamic = "force-dynamic";

/** HR4: rekap hadir, terlambat, izin, dan tanpa izin. Izin baru memengaruhi nilai setelah disetujui. */
export default async function HrKehadiranPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireHr();
  const today = todayWib();
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(sp.dari ?? "") ? sp.dari! : `${today.slice(0, 7)}-01`;
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(sp.sampai ?? "") ? sp.sampai! : today;
  const [L, rekap, leaves] = await Promise.all([loadLookups(), rekapKehadiran(dari, sampai), all("leave_requests")]);
  const rows = workers(L)
    .filter((x) => !sp.brand || L.brandsOf(x.id).includes(sp.brand))
    .filter((x) => u.brandIds === "all" || L.brandsOf(x.id).some((b) => (u.brandIds as string[]).includes(b)))
    .map((x) => ({ x, r: rekap.get(x.id) }))
    .filter((v) => v.r);
  const menunggu = leaves.filter((l) => l.status === "diajukan" && (l.tgl_selesai || l.tgl_mulai) >= addDays(today, -60)).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Kehadiran & izin" desc="Rekap sesi yang sudah lewat. Kehadiran = hadir ÷ (hadir + tanpa izin + izin menunggu). Izin yang masih diajukan belum memengaruhi nilai." />
      <HrTabs active="/hr/kehadiran" />
      <AutoForm action="/hr/kehadiran" className="flex flex-wrap items-end gap-2 text-sm">
        <label>Dari<input type="date" name="dari" defaultValue={dari} className={input} /></label>
        <label>Sampai<input type="date" name="sampai" defaultValue={sampai} className={input} /></label>
        <label>Brand<select name="brand" defaultValue={sp.brand ?? ""} className={input}><option value="">Semua brand</option>{L.brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}</select></label>
      </AutoForm>
      {menunggu > 0 && (
        <Alert tone="amber">
          {menunggu} pengajuan izin/libur masih menunggu keputusan. <Link prefetch={false} className="underline" href="/approval">Buka Pusat Approval</Link>
        </Alert>
      )}
      <Card title={`${fmtDate(dari)} – ${fmtDate(sampai)}`}>
        <Table head={["Nama", "Terjadwal", "Hadir", "Terlambat", "Izin disetujui", "Tanpa izin", "Izin menunggu", "Kehadiran"]} empty={!rows.length}>
          {rows.map(({ x, r }) => {
            // K2: izin yang disetujui tidak dihitung sebagai ketidakhadiran.
            const dasar = r!.hadir + r!.tanpa_izin + r!.menunggu;
            const hadirPct = dasar ? r!.hadir / dasar : null;
            return (
              <tr key={x.id}>
                <Td className="font-medium"><Link prefetch={false} className="text-link hover:underline" href={`/orang/${x.id}`}>{x.nama_lengkap}</Link></Td>
                <Td className="tabular-nums">{r!.terjadwal}</Td>
                <Td className="tabular-nums">{r!.hadir}</Td>
                <Td className="tabular-nums">{r!.terlambat}</Td>
                <Td className="tabular-nums">{r!.izin}</Td>
                <Td className={`tabular-nums ${r!.tanpa_izin ? "font-semibold text-rose-600" : ""}`}>{r!.tanpa_izin}</Td>
                <Td className="tabular-nums">{r!.menunggu}</Td>
                <Td className="tabular-nums">{pct(hadirPct, 0)}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
