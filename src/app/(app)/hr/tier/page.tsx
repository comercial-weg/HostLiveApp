import Link from "next/link";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { workers } from "@/lib/domain/hr";
import { canSetTier } from "@/lib/domain/master";
import { tierAt } from "@/lib/domain/payment";
import { namaTier } from "@/lib/domain/tier";
import { can } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { fmtDate, todayWib } from "@/lib/time";
import { Badge, Card, LinkBtn, PageHeader, Table, Td, rupiah } from "@/components/ui";
import { HrTabs, requireHr } from "../_tabs";

export const dynamic = "force-dynamic";

/** HR3: tier dan tarif. Tier berlaku mulai Senin; perubahan tidak mengubah bayaran periode yang sudah dikunci. */
export default async function HrTierPage() {
  const u = await requireHr();
  const [L, tiers, rates, settings] = await Promise.all([loadLookups(), all("worker_tiers"), all("rate_cards"), getSettings()]);
  const today = todayWib();
  const hosts = workers(L).filter((x) => L.profile.get(x.id)?.jenis === "host" && L.profile.get(x.id)?.status_kerja === "freelance" && x.status !== "keluar");
  const tarifHost = rates
    .filter((r) => r.peran === "host" && r.status_kerja === "freelance" && !r.deleted_at)
    .sort((a, b) => String(a.tier || "0").localeCompare(String(b.tier || "0")) || b.berlaku_mulai.localeCompare(a.berlaku_mulai));
  const berlaku = (r: (typeof rates)[number]) => r.berlaku_mulai <= today && (!r.berlaku_sampai || r.berlaku_sampai >= today);
  const edit = canSetTier(u);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Tier & tarif"
        desc="Tier host freelance dengan tanggal mulai berlaku (selalu Senin). Perubahan tidak mengubah bayaran periode yang sudah dikunci."
        actions={can(u, "master", "K") || can(u, "tarif") ? <LinkBtn href="/master/rate-cards">Rate card</LinkBtn> : undefined}
      />
      <HrTabs active="/hr/tier" />
      <Card title="Tarif host freelance">
        <Table head={["Tier", "Brand", "Jenis jam", "Nilai", "Berlaku", "Status"]} empty={!tarifHost.length}>
          {tarifHost.map((r) => (
            <tr key={r.id}>
              <Td>{r.tier ? namaTier(settings, String(r.tier)) : "Tanpa tier"}</Td>
              <Td>{r.brand_id ? L.brandName(r.brand_id) : "Semua"}</Td>
              <Td>{r.jenis_jam}</Td>
              <Td className="tabular-nums">{rupiah(r.nilai)}/{r.satuan || "jam"}</Td>
              <Td className="text-xs">{fmtDate(r.berlaku_mulai)} – {r.berlaku_sampai ? fmtDate(r.berlaku_sampai) : "seterusnya"}</Td>
              <Td>{berlaku(r) ? <Badge tone="green">berlaku</Badge> : r.berlaku_mulai > today ? <Badge tone="blue">mulai {fmtDate(r.berlaku_mulai)}</Badge> : <Badge tone="gray">lama</Badge>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title="Tier per host">
        <Table head={["Host", "Tier sekarang", "Berlaku sejak", "Tier berikutnya", ""]} empty={!hosts.length}>
          {hosts.map((x) => {
            const now = tierAt(tiers, x.id, today);
            const mine = tiers.filter((t) => t.user_id === x.id && !t.deleted_at).sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai));
            const cur = mine.find((t) => t.berlaku_mulai <= today);
            const next = mine.filter((t) => t.berlaku_mulai > today).pop();
            return (
              <tr key={x.id}>
                <Td className="font-medium">{x.nama_lengkap}</Td>
                <Td>{now ? <Badge tone="violet">{namaTier(settings, now)}</Badge> : <Badge tone="amber">belum ada tier</Badge>}</Td>
                <Td>{cur ? fmtDate(cur.berlaku_mulai) : "-"}</Td>
                <Td>{next ? `${namaTier(settings, next.tier)} mulai ${fmtDate(next.berlaku_mulai)}` : "-"}</Td>
                <Td>{edit && <Link prefetch={false} className="text-link hover:underline" href={`/master/users/${x.id}#tier`}>Atur tier</Link>}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
