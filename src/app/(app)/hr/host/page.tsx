import Link from "next/link";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { kontrakTerbaru, sisaHari, workers } from "@/lib/domain/hr";
import { tierAt } from "@/lib/domain/payment";
import { can } from "@/lib/rbac";
import { fmtDate, todayWib } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, StatusBadge, Table, Td, input } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { HrTabs, requireHr } from "../_tabs";

export const dynamic = "force-dynamic";

/** HR1: data host & OP — profil, status kerja, brand, status aktif. */
export default async function HrHostPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireHr();
  const [L, contracts, tiers] = await Promise.all([loadLookups(), all("contracts"), all("worker_tiers")]);
  const today = todayWib();
  const rows = workers(L)
    .filter((x) => !sp.jenis || L.profile.get(x.id)?.jenis === sp.jenis)
    .filter((x) => !sp.kerja || L.profile.get(x.id)?.status_kerja === sp.kerja)
    .filter((x) => !sp.status || x.status === sp.status)
    .filter((x) => !sp.brand || L.brandsOf(x.id).includes(sp.brand))
    .filter((x) => u.brandIds === "all" || L.brandsOf(x.id).some((b) => (u.brandIds as string[]).includes(b)));
  const detail = can(u, "master");
  // Spesifikasi H5: status karyawan/freelance menentukan cara bayar, pengingat Talenta, dan menu pengajuan.
  const tanpaStatus = L.users.filter((x) => {
    if (x.deleted_at || x.status === "keluar") return false;
    const roles = L.rolesOf(x.id).filter((r) => /^(host|op)_/.test(r));
    if (!roles.length) return false;
    const p = L.profile.get(x.id);
    if (!p || !["freelance", "inhouse"].includes(p.status_kerja)) return true;
    return !roles.some((r) => r.endsWith(p.status_kerja === "inhouse" ? "_inhouse" : "_freelance"));
  });
  return (
    <div className="space-y-4">
      <PageHeader title="Data host" desc="Profil, status freelance atau karyawan, brand, dan status aktif host & OP. Ubah data lewat halaman akun." />
      <HrTabs active="/hr/host" />
      {tanpaStatus.length > 0 && (
        <Alert tone="amber">
          {tanpaStatus.length} akun host/OP belum punya status kerja atau statusnya tidak sesuai peran: {tanpaStatus.map((x) => x.nama_lengkap).join(", ")}. Status ini menentukan cara bayar, pengingat Talenta, dan menu pengajuan; perbaiki di halaman akun.
        </Alert>
      )}
      <AutoForm action="/hr/host" className="flex flex-wrap items-end gap-2 text-sm">
        <label>Peran<select name="jenis" defaultValue={sp.jenis ?? ""} className={input}><option value="">Host & OP</option><option value="host">Host</option><option value="op">OP</option></select></label>
        <label>Status kerja<select name="kerja" defaultValue={sp.kerja ?? ""} className={input}><option value="">Semua</option><option value="freelance">Freelance</option><option value="inhouse">Karyawan</option></select></label>
        <label>Status akun<select name="status" defaultValue={sp.status ?? ""} className={input}><option value="">Semua</option>{["onboarding", "aktif", "nonaktif", "keluar"].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Brand<select name="brand" defaultValue={sp.brand ?? ""} className={input}><option value="">Semua brand</option>{L.brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}</select></label>
      </AutoForm>
      <Card title={`${rows.length} orang`}>
        <Table head={["Nama", "Peran", "Status kerja", "Brand", "Status", "Kontrak s.d.", "Tier"]} empty={!rows.length}>
          {rows.map((x) => {
            const p = L.profile.get(x.id)!;
            const c = kontrakTerbaru(contracts, x.id);
            const sisa = c?.selesai ? sisaHari(c.selesai, today) : null;
            const tier = p.jenis === "host" && p.status_kerja === "freelance" ? tierAt(tiers, x.id, today) : null;
            return (
              <tr key={x.id}>
                <Td><Link prefetch={false} className="font-medium text-link hover:underline" href={detail ? `/master/users/${x.id}` : `/orang/${x.id}`}>{x.nama_lengkap}</Link></Td>
                <Td>{p.jenis === "op" ? "OP" : "Host"}</Td>
                <Td>{p.status_kerja === "inhouse" ? "Karyawan" : "Freelance"}</Td>
                <Td className="text-xs">{L.brandsOf(x.id).map(L.brandName).join(", ") || "-"}</Td>
                <Td><StatusBadge status={x.status} /></Td>
                <Td className="text-xs">{c?.selesai ? <span className={sisa! < 0 ? "text-rose-600" : sisa! <= 30 ? "text-amber-700" : ""}>{fmtDate(c.selesai)}{sisa! < 0 ? " (habis)" : sisa! <= 30 ? ` (${sisa} hari)` : ""}</span> : c ? "tanpa batas" : "-"}</Td>
                <Td>{tier === null ? "-" : tier ? <Badge tone="violet">Tier {tier}</Badge> : <Badge tone="amber">belum ada tier</Badge>}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
