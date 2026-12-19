import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { where } from "@/lib/db";
import { AVAIL_BLOCKS } from "@/lib/domain/schedule";
import { addDays, fmtDate, mondayOf, namaHari, todayWib } from "@/lib/time";
import { Card, PageHeader, btn } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { saveAvailabilityAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function KetersediaanPage({ searchParams }: { searchParams: Promise<{ minggu?: string }> }) {
  const u = await requireUser("pengajuan", "I");
  const sp = await searchParams;
  const monday = mondayOf(sp.minggu || addDays(todayWib(), 7));
  const rows = await where("availability", (a) => a.user_id === u.id && a.minggu === monday);
  const val = (tanggal: string, b: number) =>
    rows.find((r) => r.tanggal === tanggal && r.jam_mulai === AVAIL_BLOCKS[b][0])?.preferensi ??
    (rows.find((r) => r.tanggal === tanggal && r.jam_mulai === "00:00")?.preferensi || "");
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Ketersediaan"
        desc={`Minggu ${fmtDate(monday)} – ${fmtDate(addDays(monday, 6))}. Form dibuka Rabu, mohon diisi sebelum Jumat siang.`}
        actions={
          <>
            <Link prefetch={false} className={btn.secondary} href={`/ketersediaan?minggu=${addDays(monday, -7)}`}>← Minggu lalu</Link>
            <Link prefetch={false} className={btn.secondary} href={`/ketersediaan?minggu=${addDays(monday, 7)}`}>Minggu depan →</Link>
          </>
        }
      />
      <Card>
        <Form action={saveAvailabilityAction}>
          <input type="hidden" name="minggu" value={monday} />
          <div className="-mx-4 overflow-x-auto sm:mx-0">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="px-2 py-2">Hari</th>
                  {AVAIL_BLOCKS.map(([a, b]) => <th key={a} className="px-2 py-2 whitespace-nowrap">{a}–{b}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {days.map((d) => (
                  <tr key={d}>
                    <td className="px-2 py-2 whitespace-nowrap font-medium">{namaHari(new Date(d + "T00:00:00Z").getUTCDay())}<div className="text-xs font-normal text-slate-500">{fmtDate(d)}</div></td>
                    {AVAIL_BLOCKS.map((_, b) => (
                      <td key={b} className="px-1 py-1">
                        <select name={`p_${d}_${b}`} defaultValue={val(d, b)} className="w-full rounded-md border border-slate-300 bg-white px-1 py-1.5 text-xs">
                          <option value="">–</option>
                          <option value="bisa">Bisa</option>
                          <option value="lebih_suka">Lebih suka</option>
                          <option value="tidak">Tidak bisa</option>
                        </select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3"><Submit>Simpan ketersediaan</Submit></div>
        </Form>
      </Card>
    </div>
  );
}
