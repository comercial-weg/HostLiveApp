import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { filterQuery, parseFilters, viewMode } from "@/lib/domain/analytics";
import { loadLookups } from "@/lib/domain/common";
import { can } from "@/lib/rbac";
import { Alert, PageHeader, btn } from "@/components/ui";
import { FilterBar } from "../../_filters";
import { PersonView } from "../../_person";

export const dynamic = "force-dynamic";

export default async function PersonPage({ params, searchParams }: { params: Promise<{ userId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { userId } = await params;
  const u = await requireUser("performa");
  const f = parseFilters(await searchParams);
  const L = await loadLookups();
  const target = L.user.get(userId);
  // Host/OP hanya boleh melihat rinciannya sendiri; Brand Approval hanya orang di brand-nya.
  const personal = viewMode(u) === "personal" || !can(u, "performa", "L") || (u.roles.every((r) => r.startsWith("host_") || r.startsWith("op_")));
  const inScope = u.brandIds === "all" || L.brandsOf(userId).some((b) => (u.brandIds as string[]).includes(b));
  if (!target || (personal && userId !== u.id) || (!personal && !inScope)) {
    return <Alert tone="red">Data orang ini di luar akses Anda.</Alert>;
  }
  return (
    <div>
      <PageHeader
        title={`Rincian performa: ${target.nama_panggilan || target.nama_lengkap}`}
        desc="Dibanding periode sebelumnya dan median tim. Data fee dan biaya tidak ditampilkan di halaman ini."
        actions={
          <>
            <Link prefetch={false} className={btn.secondary} href={`/dashboard?${filterQuery(f)}`}>← Dashboard</Link>
            <a className={btn.secondary} href={`/api/analytics/orang?${filterQuery(f, { user: userId })}`}>Ekspor Excel</a>
          </>
        }
      />
      <FilterBar f={f} L={L} brandIds={u.brandIds} action={`/dashboard/orang/${userId}`} showPeople={false} />
      <PersonView viewer={u} userId={userId} f={f} />
    </div>
  );
}
