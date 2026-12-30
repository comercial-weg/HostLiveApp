import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadLookups } from "@/lib/domain/common";
import { KLAIM_HARI, canClaimPayday, paydaySessions } from "@/lib/domain/payday-claim";
import { jenisLabel } from "@/lib/domain/adjustment";
import { fmtDate, fmtRange } from "@/lib/time";
import { Alert, Badge, Card, Field, PageHeader, StatusBadge, input, rupiah } from "@/components/ui";
import { PlatformTag } from "@/components/icons";
import { Form, Submit } from "@/components/form";
import { paydayClaimAction } from "./actions";

export const dynamic = "force-dynamic";

/** Revisi poin 15: lembur dan transport Payday/midnight sale dari akun Host in-house/OP. */
export default async function PaydayClaimPage() {
  const u = await requireUser("adjustment", "I");
  const L = await loadLookups();
  if (!canClaimPayday(L, u.id)) redirect("/pengajuan");
  const rows = await paydaySessions(u.id);
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <PageHeader title="Lembur & transport Payday" desc={`Sesi Payday/Twindate dan midnight sale yang sudah Anda jalani dalam ${KLAIM_HARI} hari terakhir. Data sesi terisi otomatis; nominal mengikuti tarif yang berlaku.`} actions={<Link prefetch={false} href="/pengajuan" className="text-sm text-link">← Pengajuan</Link>} />
      <Alert tone="blue">Alur: diajukan → disetujui atau ditolak Koordinator (dengan alasan). Yang disetujui masuk hitungan fee periode tanggal sesinya dan tercatat di log audit. Jam additional 22.00–02.00 pada jadwal sudah dihitung otomatis; ajukan lembur hanya untuk jam di luar jadwal.</Alert>
      {!rows.length && <Card><p className="py-4 text-center text-sm text-slate-500">Belum ada sesi Payday atau midnight sale yang sudah selesai.</p></Card>}
      {rows.map((r) => {
        const lembur = r.claims.find((c) => c.jenis === "lembur_payday" && c.status !== "ditolak" && c.status !== "dibatalkan");
        const transport = r.claims.find((c) => c.jenis === "transport_payday" && c.status !== "ditolak" && c.status !== "dibatalkan");
        return (
          <Card key={r.a.id}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500">{fmtDate(r.s.tanggal, true)}</div>
                <div className="flex flex-wrap items-center gap-x-1.5 text-lg font-semibold">{fmtRange(r.s.mulai_at, r.s.selesai_at)} · {L.brandName(r.s.brand_id)} <PlatformTag nama={L.platformName(r.s.platform_id)} kode={L.platform.get(r.s.platform_id)?.kode} /></div>
                <div className="text-xs text-slate-500">{r.a.peran.toUpperCase()} · {L.studioName(r.s.studio_id)}</div>
              </div>
              <div className="flex flex-col items-end gap-1">
                {r.campaign && <Badge tone="violet">{r.campaign.nama}</Badge>}
                {r.midnight && <Badge tone="blue">Midnight</Badge>}
              </div>
            </div>
            {r.claims.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm">
                {r.claims.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <Link prefetch={false} href={`/penyesuaian/${c.id}`} className="text-link hover:underline">{c.nomor} · {jenisLabel(c.jenis)}{c.nilai_jam ? ` · ${c.nilai_jam} jam` : ""}{c.nilai_rupiah ? ` · ${rupiah(c.nilai_rupiah)}` : ""}</Link>
                    <StatusBadge status={c.status} />
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 space-y-3">
              {!lembur && (
                <details className="rounded-xl border border-slate-200 p-3">
                  <summary className="cursor-pointer font-medium">Ajukan lembur{r.lemburRate ? <span className="ml-1 text-xs font-normal text-slate-500">· {rupiah(r.lemburRate.nilai ?? 0)}/jam</span> : null}</summary>
                  {r.lemburRate ? (
                    <Form action={paydayClaimAction} className="mt-3 space-y-3" resetOnSuccess>
                      <input type="hidden" name="assignment_id" value={r.a.id} />
                      <input type="hidden" name="jenis" value="lembur_payday" />
                      <Field label="Jam lembur di luar jadwal"><input type="number" name="jam" min={0.5} max={8} step={0.5} inputMode="decimal" required className={input} placeholder="mis. 1,5" /></Field>
                      <Field label="Keterangan"><textarea name="alasan" rows={2} required className={input} placeholder="mis. lanjut sampai 03.00 menutup flash sale" /></Field>
                      <Field label="Bukti jam selesai" hint="Screenshot dashboard live atau chat dengan Koordinator."><input type="file" name="bukti" accept="image/*,application/pdf" required className="text-sm" /></Field>
                      <Submit className="w-full">Kirim pengajuan lembur</Submit>
                    </Form>
                  ) : <p className="mt-2 text-sm text-amber-700">Tarif lembur untuk peran Anda belum diatur. Hubungi Koordinator.</p>}
                </details>
              )}
              {!transport && (
                r.transportAuto ? <p className="text-sm text-slate-500">Transport tanggal ini sudah dihitung otomatis dari kalender kampanye.</p>
                : r.transportRate?.nilai ? (
                  <Form action={paydayClaimAction} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
                    <input type="hidden" name="assignment_id" value={r.a.id} />
                    <input type="hidden" name="jenis" value="transport_payday" />
                    <span className="text-sm">Transport <b>{rupiah(r.transportRate.nilai)}</b></span>
                    <Submit kind="secondary">Ajukan transport</Submit>
                  </Form>
                ) : <p className="text-sm text-slate-500">Tarif transport untuk peran Anda belum diatur.</p>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
