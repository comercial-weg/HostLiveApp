import { loadLookups } from "@/lib/domain/common";
import { RIWAYAT_ENTITAS, diffAudit, riwayatPerubahan } from "@/lib/domain/hr";
import { addDays, fmtDateTime, todayWib } from "@/lib/time";
import { Card, PageHeader, Table, Td, input } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { HrTabs, requireHr } from "../_tabs";

export const dynamic = "force-dynamic";

/** HR5: riwayat perubahan tarif, tier, kontrak, dan bayaran — siapa, nilai lama, nilai baru, kapan. Hanya-baca. */
export default async function HrRiwayatPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  await requireHr();
  const today = todayWib();
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(sp.dari ?? "") ? sp.dari! : addDays(today, -30);
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(sp.sampai ?? "") ? sp.sampai! : today;
  const entitas = sp.entitas && sp.entitas in RIWAYAT_ENTITAS ? sp.entitas : "";
  const [L, logs] = await Promise.all([loadLookups(), riwayatPerubahan({ entitas, dari, sampai })]);
  const shown = logs.slice(0, 300);
  return (
    <div className="space-y-4">
      <PageHeader title="Riwayat perubahan" desc="Siapa mengubah tarif, tier, kontrak, atau bayaran, dengan nilai lama, nilai baru, dan waktunya. Riwayat tidak bisa dihapus." />
      <HrTabs active="/hr/riwayat" />
      <AutoForm action="/hr/riwayat" className="flex flex-wrap items-end gap-2 text-sm">
        <label>Jenis<select name="entitas" defaultValue={entitas} className={input}><option value="">Semua</option>{Object.entries(RIWAYAT_ENTITAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Dari<input type="date" name="dari" defaultValue={dari} className={input} /></label>
        <label>Sampai<input type="date" name="sampai" defaultValue={sampai} className={input} /></label>
      </AutoForm>
      <Card title={`${logs.length} perubahan${logs.length > shown.length ? ` (300 terbaru ditampilkan)` : ""}`}>
        <Table head={["Waktu", "Oleh", "Jenis", "Aksi", "Perubahan"]} empty={!shown.length}>
          {shown.map((l) => {
            const d = diffAudit(l.data_sebelum, l.data_sesudah);
            const orang = (l.data_sesudah as { user_id?: string } | null)?.user_id || (l.data_sebelum as { user_id?: string } | null)?.user_id;
            return (
              <tr key={l.id}>
                <Td className="whitespace-nowrap text-xs">{fmtDateTime(l.waktu || l.created_at)}</Td>
                <Td>{l.aktor_id ? L.userName(l.aktor_id) : "Sistem"}</Td>
                <Td>{RIWAYAT_ENTITAS[l.entitas] ?? l.entitas}{orang ? <div className="text-xs text-slate-500">{L.userName(orang)}</div> : null}</Td>
                <Td>{l.aksi}</Td>
                <Td className="text-xs">
                  {d.length ? (
                    <ul className="min-w-0 space-y-0.5">
                      {d.slice(0, 6).map((x) => (
                        <li key={x.kolom} className="[overflow-wrap:anywhere]"><span className="text-slate-500">{x.kolom}:</span> <span className="line-through decoration-rose-400">{x.lama.slice(0, 60)}</span> → <span className="font-medium">{x.baru.slice(0, 60)}</span></li>
                      ))}
                      {d.length > 6 && <li className="text-slate-400">+{d.length - 6} kolom lain</li>}
                    </ul>
                  ) : "–"}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
