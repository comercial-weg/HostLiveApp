import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { bulanPanjang, todayWib, wibParts } from "@/lib/time";
import { Badge, Card, PageHeader, Table, Td, btn, input, num, rupiah } from "@/components/ui";
import { loadLookups } from "@/lib/domain/common";
import { JENIS_ADJ, adjustmentBrand, jenisLabel } from "@/lib/domain/adjustment";

export const dynamic = "force-dynamic";

export default async function LaporanAdj({ searchParams }: { searchParams: Promise<{ bulan?: string }> }) {
  const u = await requireUser("adjustment");
  if (!hasRole(u, "super_admin", "manager", "koordinator", "hr", "brand_approval", "finance")) redirect("/penyesuaian");
  const bulan = (await searchParams).bulan || todayWib().slice(0, 7);
  const [y, m] = bulan.split("-").map(Number);
  const [adjs, L] = await Promise.all([all("adjustments"), loadLookups()]);
  const list = [];
  for (const a of adjs) {
    if (!wibParts(a.created_at).date.startsWith(bulan) || a.status === "dibatalkan") continue;
    if (u.brandIds !== "all" && !canSeeBrand(u, await adjustmentBrand(a, L))) continue;
    list.push(a);
  }
  const perPerson = new Map<string, { n: number; jam: number; rp: number; jenis: Record<string, number> }>();
  const perJenis = new Map<string, { n: number; jam: number; rp: number }>();
  for (const a of list) {
    const p = perPerson.get(a.user_id) ?? { n: 0, jam: 0, rp: 0, jenis: {} };
    p.n++;
    p.jenis[a.jenis] = (p.jenis[a.jenis] ?? 0) + 1;
    if (a.status === "disetujui") {
      p.jam += a.nilai_jam ?? 0;
      p.rp += a.nilai_rupiah ?? 0;
    }
    perPerson.set(a.user_id, p);
    const j = perJenis.get(a.jenis) ?? { n: 0, jam: 0, rp: 0 };
    j.n++;
    if (a.status === "disetujui") {
      j.jam += a.nilai_jam ?? 0;
      j.rp += a.nilai_rupiah ?? 0;
    }
    perJenis.set(a.jenis, j);
  }
  const people = [...perPerson.entries()].sort((a, b) => b[1].n - a[1].n);
  return (
    <div className="space-y-5">
      <PageHeader
        title={`Laporan catatan manual · ${bulanPanjang(m)} ${y}`}
        desc="Orang dengan 3 catatan atau lebih dalam sebulan diberi tanda untuk dibahas."
        actions={
          <form className="flex gap-2">
            <input type="month" name="bulan" defaultValue={bulan} className={input} />
            <button className={btn.secondary}>Tampilkan</button>
          </form>
        }
      />
      <Card title="Per orang">
        <Table head={["Nama", "Jumlah", "Rincian jenis", "Jam disetujui", "Rupiah disetujui", ""]} empty={!people.length}>
          {people.map(([uid, p]) => (
            <tr key={uid}>
              <Td>{L.userName(uid)}</Td>
              <Td>{p.n} {p.n >= 3 && <Badge tone="red">perlu dibahas</Badge>}</Td>
              <Td className="text-xs">{Object.entries(p.jenis).map(([j, n]) => `${jenisLabel(j)} ×${n}`).join(", ")}</Td>
              <Td>{num(p.jam, 2)}</Td>
              <Td>{rupiah(p.rp)}</Td>
              <Td><Link prefetch={false} className="text-xs text-indigo-700 hover:underline" href={`/penyesuaian?orang=${uid}`}>Lihat</Link></Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Per jenis">
        <Table head={["Jenis", "Jumlah", "Jam disetujui", "Rupiah disetujui"]} empty={!perJenis.size}>
          {Object.keys(JENIS_ADJ).filter((j) => perJenis.has(j)).map((j) => {
            const v = perJenis.get(j)!;
            return (
              <tr key={j}>
                <Td>{jenisLabel(j)}</Td>
                <Td>{v.n}</Td>
                <Td>{num(v.jam, 2)}</Td>
                <Td>{rupiah(v.rp)}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
