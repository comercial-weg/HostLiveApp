import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loadLookups } from "@/lib/domain/common";
import { tierAt } from "@/lib/domain/payment";
import { all } from "@/lib/db";
import { ROLE_NAMES, RoleCode, can } from "@/lib/rbac";
import { todayWib } from "@/lib/time";
import { Badge, Card, LinkBtn, PageHeader, StatusBadge, Table, Td, btn, input } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";

export const dynamic = "force-dynamic";

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; peran?: string; status?: string; brand?: string }> }) {
  const u = await requireUser("master");
  const sp = await searchParams;
  const L = await loadLookups();
  const [contracts, tiers] = await Promise.all([all("contracts"), all("worker_tiers")]);
  const today = todayWib();
  const q = (sp.q ?? "").toLowerCase();
  const users = L.users
    .filter((x) => !q || [x.nama_lengkap, x.nama_panggilan, x.no_wa, x.email].some((v) => (v ?? "").toLowerCase().includes(q)))
    .filter((x) => !sp.peran || L.rolesOf(x.id).includes(sp.peran as RoleCode))
    .filter((x) => !sp.status || x.status === sp.status)
    .filter((x) => !sp.brand || L.brandsOf(x.id).includes(sp.brand))
    .sort((a, b) => a.nama_lengkap.localeCompare(b.nama_lengkap));
  const admin = can(u, "master", "K");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Akun, peran, dan profil"
        desc="Satu akun bisa punya lebih dari satu peran dan dibatasi per brand."
        actions={
          <>
            <LinkBtn href="/master">← Data Master</LinkBtn>
            {admin && <LinkBtn href="/master/import?jenis=akun">Impor Excel</LinkBtn>}
            {admin && <LinkBtn href="/master/users/baru" kind="primary">+ Akun baru</LinkBtn>}
          </>
        }
      />
      <Card>
        <AutoForm action="/master/users" className="mb-3 grid gap-2 sm:grid-cols-5">
          <input name="q" defaultValue={sp.q} placeholder="Cari nama, WA, email" className={input + " sm:col-span-2"} />
          <select name="peran" defaultValue={sp.peran ?? ""} className={input}>
            <option value="">Semua peran</option>
            {Object.entries(ROLE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select name="brand" defaultValue={sp.brand ?? ""} className={input}>
            <option value="">Semua brand</option>
            {L.brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
          </select>
          <div className="flex gap-2">
            <select name="status" defaultValue={sp.status ?? ""} className={input}>
              <option value="">Semua status</option>
              {["onboarding", "aktif", "nonaktif", "keluar"].map((s) => <option key={s}>{s}</option>)}
            </select>
            <button className={btn.secondary}>Cari</button>
          </div>
        </AutoForm>
        <Table head={["Nama", "Kontak", "Peran", "Brand (✓ boleh dijadwalkan)", "Profil", "Kontrak", "Status", "Login terakhir"]} empty={!users.length}>
          {users.map((x) => {
            const p = L.profile.get(x.id);
            const c = contracts.filter((k) => k.user_id === x.id).sort((a, b) => b.mulai.localeCompare(a.mulai))[0];
            const access = L.access.filter((a) => a.user_id === x.id);
            const expired = c && c.selesai && c.selesai < today;
            return (
              <tr key={x.id}>
                <Td>
                  <Link prefetch={false} href={`/master/users/${x.id}`} className="font-medium text-link hover:underline">{x.nama_lengkap}</Link>
                  {x.nama_panggilan && <div className="text-xs text-slate-500">{x.nama_panggilan}</div>}
                </Td>
                <Td className="text-xs">{x.no_wa}<br />{x.email}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {L.rolesOf(x.id).map((r) => <Badge key={r} tone="violet">{ROLE_NAMES[r]}</Badge>)}
                  </div>
                </Td>
                <Td className="text-xs">{access.map((a) => `${L.brandName(a.brand_id)}${a.boleh_dijadwalkan ? " ✓" : ""}`).join(", ") || "-"}</Td>
                <Td className="text-xs">
                  {p ? `${p.jenis} · ${p.status_kerja}${p.jenis_kelamin ? " · " + p.jenis_kelamin : ""}` : "-"}
                  {p?.jenis === "host" && p.status_kerja === "freelance" && (
                    <div className="mt-0.5">{tierAt(tiers, x.id, today) ? <Badge tone="violet">Tier {tierAt(tiers, x.id, today)}</Badge> : <Badge tone="amber">belum ada tier</Badge>}</div>
                  )}
                </Td>
                <Td className="text-xs">{c ? <span className={expired ? "text-rose-600" : ""}>{c.jenis} s.d. {c.selesai || "—"}{expired ? " (habis)" : ""}</span> : "-"}</Td>
                <Td><StatusBadge status={x.status} /></Td>
                <Td className="text-xs">{x.last_login ? new Date(x.last_login).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "-"}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
