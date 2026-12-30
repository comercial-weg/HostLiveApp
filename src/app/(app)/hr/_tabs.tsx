import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canHr } from "@/lib/nav";
import { chip, chipRow } from "@/components/ui";

export const HR_TABS = [
  ["/hr/host", "Data host"],
  ["/hr/kontrak", "Kontrak"],
  ["/hr/tier", "Tier & tarif"],
  ["/hr/kehadiran", "Kehadiran & izin"],
  ["/hr/riwayat", "Riwayat perubahan"],
] as const;

/** Menu HR (Spesifikasi F1, HR1–HR5): HR, Koordinator live, Manager, Super Admin. */
export async function requireHr() {
  const u = await requireUser();
  if (!canHr(u)) redirect("/");
  return u;
}

export function HrTabs({ active }: { active: string }) {
  return (
    <nav className={chipRow} aria-label="Menu HR">
      {HR_TABS.map(([href, label]) => (
        <Link key={href} prefetch={false} href={href} className={chip(href === active)} aria-current={href === active ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}
