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
          <div className="hidden grid-cols-[7rem_repeat(var(--n),minmax(0,1fr))] gap-2 px-1 pb-2 text-xs font-medium text-slate-500 sm:grid" style={{ ["--n" as string]: AVAIL_BLOCKS.length }}>
            <span>Hari</span>
            {AVAIL_BLOCKS.map(([a, b]) => <span key={a} className="whitespace-nowrap">{a}–{b}</span>)}
          </div>
          <div className="divide-y divide-slate-100">
            {days.map((d) => (
              <div key={d} className="grid grid-cols-2 gap-2 py-2 sm:grid-cols-[7rem_repeat(var(--n),minmax(0,1fr))] sm:items-center" style={{ ["--n" as string]: AVAIL_BLOCKS.length }}>
                <div className="col-span-2 text-sm font-medium sm:col-span-1">
                  {namaHari(new Date(d + "T00:00:00Z").getUTCDay())}
                  <span className="ml-1 text-xs font-normal text-slate-500 sm:ml-0 sm:block">{fmtDate(d)}</span>
                </div>
                {AVAIL_BLOCKS.map(([a, z], b) => (
                  <label key={b} className="block">
                    <span className="mb-0.5 block text-[11px] text-slate-500 sm:hidden">{a}–{z}</span>
                    <select name={`p_${d}_${b}`} defaultValue={val(d, b)} aria-label={`${fmtDate(d)} ${a}–${z}`} className="w-full rounded-md border border-slate-300 bg-white px-1 py-1.5 text-xs">
                      <option value="">–</option>
                      <option value="bisa">Bisa</option>
                      <option value="lebih_suka">Lebih suka</option>
                      <option value="tidak">Tidak bisa</option>
                    </select>
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="mt-3"><Submit>Simpan ketersediaan</Submit></div>
        </Form>
      </Card>
    </div>
  );
}
