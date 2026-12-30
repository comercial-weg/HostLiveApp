import Link from "next/link";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { kontrakTerbaru, sisaHari, workers } from "@/lib/domain/hr";
import { can, hasRole } from "@/lib/rbac";
import { fmtDate, todayWib } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, Table, Td, chip, chipRow } from "@/components/ui";
import { HrTabs, requireHr } from "../_tabs";

export const dynamic = "force-dynamic";

/** HR2: kontrak — tanggal mulai/berakhir, file kontrak, dan pengingat sebelum habis. */
export default async function HrKontrakPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireHr();
  const [L, contracts] = await Promise.all([loadLookups(), all("contracts")]);
  const today = todayWib();
  const filter = ["habis", "segera", "tanpa"].includes(sp.f ?? "") ? sp.f! : "";
  const rows = workers(L)
    .filter((x) => u.brandIds === "all" || L.brandsOf(x.id).some((b) => (u.brandIds as string[]).includes(b)))
    .map((x) => {
      const c = kontrakTerbaru(contracts, x.id);
      return { x, c, sisa: c?.selesai ? sisaHari(c.selesai, today) : null };
    })
    .filter((r) => (filter === "habis" ? r.sisa !== null && r.sisa < 0 : filter === "segera" ? r.sisa !== null && r.sisa >= 0 && r.sisa <= 30 : filter === "tanpa" ? !r.c : true))
    .sort((a, b) => (a.sisa ?? 99999) - (b.sisa ?? 99999));
  const segera = rows.filter((r) => r.sisa !== null && r.sisa >= 0 && r.sisa <= 30).length;
  const edit = can(u, "master", "K") || hasRole(u, "hr");
  return (
    <div className="space-y-4">
      <PageHeader title="Kontrak" desc="Tanggal mulai dan berakhir, file kontrak, dan pengingat. Pengingat otomatis dikirim ke HR, Koordinator, dan orangnya 30 dan 7 hari sebelum kontrak habis." />
      <HrTabs active="/hr/kontrak" />
      <nav className={chipRow}>
        {[["", "Semua"], ["segera", "Habis ≤30 hari"], ["habis", "Sudah habis"], ["tanpa", "Belum ada kontrak"]].map(([k, l]) => (
          <Link key={k} prefetch={false} href={k ? `/hr/kontrak?f=${k}` : "/hr/kontrak"} className={chip(filter === k)}>{l}</Link>
        ))}
      </nav>
      {segera > 0 && !filter && <Alert tone="amber">{segera} kontrak berakhir dalam 30 hari.</Alert>}
      <Card>
        <Table head={["Nama", "Jenis", "Brand", "Mulai", "Berakhir", "Sisa", "File", ""]} empty={!rows.length}>
          {rows.map(({ x, c, sisa }) => (
            <tr key={x.id}>
              <Td className="font-medium">{x.nama_lengkap}</Td>
              <Td>{c?.jenis ?? "-"}</Td>
              <Td className="text-xs">{c ? ((Array.isArray(c.brand_ids) ? (c.brand_ids as string[]) : []).map(L.brandName).join(", ") || "-") : "-"}</Td>
              <Td>{c?.mulai ? fmtDate(c.mulai) : "-"}</Td>
              <Td>{c ? (c.selesai ? fmtDate(c.selesai) : "tanpa batas") : "-"}</Td>
              <Td>{sisa === null ? (c ? "-" : <Badge tone="gray">belum ada</Badge>) : sisa < 0 ? <Badge tone="red">habis {-sisa} hari</Badge> : sisa <= 30 ? <Badge tone="amber">{sisa} hari</Badge> : `${sisa} hari`}</Td>
              <Td>{c?.file_pdf ? <a className="text-link underline" href={c.file_pdf} target="_blank">lihat</a> : <span className="text-xs text-slate-400">belum diunggah</span>}</Td>
              <Td>{edit && <Link prefetch={false} className="text-link hover:underline" href={`/master/users/${x.id}#kontrak`}>Kelola</Link>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
