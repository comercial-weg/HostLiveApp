import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { loadLookups } from "@/lib/domain/common";
import { KLAIM_HARI, canClaimPayday, nominalTransport, paydayDays } from "@/lib/domain/payday-claim";
import { fmtDate, fmtRange } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, StatusBadge, rupiah } from "@/components/ui";
import { PlatformTag } from "@/components/icons";
import { Form, Submit } from "@/components/form";
import { paydayClaimAction } from "./actions";

export const dynamic = "force-dynamic";

/** Spesifikasi B5–B6: transport dan makan Payday/Twindate untuk host karyawan, satu pengajuan per tanggal. */
export default async function PaydayClaimPage() {
  const u = await requireUser("adjustment", "I");
  const [L, settings] = await Promise.all([loadLookups(), getSettings()]);
  if (!canClaimPayday(L, u.id)) redirect("/pengajuan");
  const days = await paydayDays(u.id);
  const n = nominalTransport(settings);
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <PageHeader
        title="Transport & makan Payday"
        desc={`Tanggal Payday dan Twindate yang sudah Anda jalani dalam ${KLAIM_HARI} hari terakhir. Satu pengajuan per tanggal: transport ${rupiah(n.transport)} + makan ${rupiah(n.makan)}.`}
        actions={<Link prefetch={false} href="/pengajuan" className="inline-flex min-h-10 items-center text-sm text-link">← Pengajuan</Link>}
      />
      <Alert tone="blue">Alur: diajukan → disetujui atau ditolak Koordinator (dengan alasan). Yang disetujui masuk periode bayar bulanan karyawan. Lembur tidak diajukan di sini, tetapi di Talenta.</Alert>
      {!days.length && <Card><p className="py-4 text-center text-sm text-slate-500">Belum ada tanggal Payday atau Twindate yang sudah Anda jalani.</p></Card>}
      {days.map((d) => (
        <Card key={d.tanggal}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-lg font-semibold">{fmtDate(d.tanggal, true)}</div>
              <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                {d.sesi.map(({ a, s }) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-1">{fmtRange(s.mulai_at, s.selesai_at)} · {L.brandName(s.brand_id)} <PlatformTag nama={L.platformName(s.platform_id)} kode={L.platform.get(s.platform_id)?.kode} /></li>
                ))}
              </ul>
            </div>
            {d.campaign && <Badge tone="violet">{d.campaign.nama}</Badge>}
          </div>
          {d.claims.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {d.claims.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                  <Link prefetch={false} href={`/penyesuaian/${c.id}`} className="inline-flex min-h-10 items-center text-link hover:underline">{c.nomor} · {rupiah(c.nilai_rupiah ?? 0)}</Link>
                  <StatusBadge status={c.status} />
                </li>
              ))}
            </ul>
          )}
          {!d.aktif && (
            <Form action={paydayClaimAction} className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
              <input type="hidden" name="tanggal" value={d.tanggal} />
              <span className="text-sm">Transport + makan <b>{rupiah(n.total)}</b></span>
              <Submit kind="secondary">Ajukan</Submit>
            </Form>
          )}
        </Card>
      ))}
    </div>
  );
}
