import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { canSeeBrand, hasRole, isHostOrOp, ownOnly } from "@/lib/rbac";
import { fmtDate } from "@/lib/time";
import { Badge, Card, LinkBtn, PageHeader, StatusBadge, Table, Td, btn, input, num, rupiah } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { loadLookups } from "@/lib/domain/common";
import { JENIS_ADJ, JENIS_PAYDAY, adjustmentBrand, approvalLevel, canDecide, jenisLabel } from "@/lib/domain/adjustment";

export const dynamic = "force-dynamic";

type SP = { status?: string; jenis?: string; orang?: string };

export default async function PenyesuaianPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requireUser("adjustment");
  const sp = await searchParams;
  const [adjs, L] = await Promise.all([all("adjustments"), loadLookups()]);
  const own = ownOnly(u, "adjustment");
  const rows: { a: (typeof adjs)[number]; brand: string; level: string; mine: boolean }[] = [];
  for (const a of adjs) {
    if (own && a.user_id !== u.id && a.pengaju_id !== u.id) continue;
    const brand = await adjustmentBrand(a, L);
    if (!own && u.brandIds !== "all" && !(brand && canSeeBrand(u, brand)) && a.user_id !== u.id) continue;
    if (sp.status && a.status !== sp.status) continue;
    if (sp.jenis && a.jenis !== sp.jenis) continue;
    if (sp.orang && a.user_id !== sp.orang) continue;
    const level = await approvalLevel(a);
    const mine = a.status === "diajukan" && (await canDecide(u, a)).ok;
    rows.push({ a, brand, level, mine });
  }
  rows.sort((x, y) => Number(y.mine) - Number(x.mine) || y.a.created_at.localeCompare(x.a.created_at));
  const waiting = rows.filter((r) => r.mine).length;
  const people = [...new Set(adjs.map((a) => a.user_id))].map((id) => ({ id, nama: L.userName(id) })).sort((a, b) => a.nama.localeCompare(b.nama));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Catatan manual"
        desc="Satu-satunya jalan mengubah jam atau nominal di luar hitungan sistem. Setiap catatan bernomor, punya alasan, bukti, dan penyetuju."
        actions={
          <>
            {hasRole(u, "super_admin", "manager", "koordinator", "hr", "brand_approval") && <LinkBtn href="/penyesuaian/laporan">Laporan bulanan</LinkBtn>}
            {(hasRole(u, "super_admin", "manager", "koordinator", "brand_approval") || isHostOrOp(u)) && <LinkBtn href="/penyesuaian/baru" kind="primary">Buat catatan</LinkBtn>}
          </>
        }
      />
      {waiting > 0 && <Badge tone="amber">{waiting} catatan menunggu keputusan Anda</Badge>}
      <Card>
        <AutoForm action="/penyesuaian" className="mb-4 grid gap-2 sm:grid-cols-4">
          <select name="status" defaultValue={sp.status ?? ""} className={input}>
            <option value="">Semua status</option>
            {["diajukan", "disetujui", "ditolak", "dibatalkan"].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select name="jenis" defaultValue={sp.jenis ?? ""} className={input}>
            <option value="">Semua jenis</option>
            {Object.entries(JENIS_ADJ).filter(([k]) => !JENIS_PAYDAY.has(k)).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          {!own ? (
            <select name="orang" defaultValue={sp.orang ?? ""} className={input}>
              <option value="">Semua orang</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
            </select>
          ) : <span />}
          <noscript><button className={btn.secondary}>Filter</button></noscript>
        </AutoForm>
        <Table head={["Nomor", "Tanggal", "Orang", "Brand", "Jenis", "Nilai", "Status", "Penyetuju", ""]} empty={!rows.length}>
          {rows.map(({ a, brand, level, mine }) => (
            <tr key={a.id} className={mine ? "bg-amber-50" : ""}>
              <Td>{a.nomor}{a.membatalkan_id && <div className="text-xs text-slate-500">catatan balik</div>}</Td>
              <Td>{fmtDate(a.created_at)}</Td>
              <Td>{L.userName(a.user_id)}</Td>
              <Td>{L.brandName(brand)}</Td>
              <Td>{jenisLabel(a.jenis)}</Td>
              <Td>
                {a.nilai_jam ? `${num(a.nilai_jam, 2)} jam ` : ""}
                {a.nilai_rupiah ? rupiah(a.nilai_rupiah) : ""}
                {!a.nilai_jam && !a.nilai_rupiah ? "-" : ""}
              </Td>
              <Td><StatusBadge status={a.status} /></Td>
              <Td className="text-xs">{a.approver_id ? L.userName(a.approver_id) : level === "manager" ? "butuh Manager" : level === "rekening" ? "Koordinator/HR" : "Koordinator"}</Td>
              <Td><Link prefetch={false} className="text-link hover:underline" href={`/penyesuaian/${a.id}`}>{mine ? "Putuskan" : "Detail"}</Link></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
