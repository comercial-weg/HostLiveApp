"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavItem } from "@/lib/nav";
import { cx } from "./ui";
import {
  Home, Bell, CalendarDays, LayoutGrid, CalendarCheck, FileSignature, Video, Clock, Activity, TrendingUp, Trophy,
  NotebookPen, Banknote, Wallet, Database, Package, ScrollText, Circle, type LucideIcon,
} from "lucide-react";

export const NAV_ICONS: Record<string, LucideIcon> = {
  beranda: Home, notifikasi: Bell, jadwal: CalendarDays, susun: LayoutGrid, ketersediaan: CalendarCheck, pengajuan: FileSignature,
  sesi: Video, absensi: Clock, tracker: Activity, dashboard: TrendingUp, leaderboard: Trophy, catatan: NotebookPen,
  pembayaran: Banknote, fee: Wallet, master: Database, produk: Package, audit: ScrollText,
};

export function NavIcon({ name, className }: { name: string; className?: string }) {
  const I = NAV_ICONS[name] ?? Circle;
  return <I className={className ?? "h-4 w-4"} aria-hidden />;
}

export function NavLinks({ groups }: { groups: { group: string; items: NavItem[] }[] }) {
  const path = usePathname();
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.group}>
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.group}</div>
          {g.items.map((i) => {
            const active = i.href === "/" ? path === "/" : path === i.href || path.startsWith(i.href + "/");
            return (
              <Link prefetch={false} key={i.href} href={i.href} className={cx("flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm", active ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-700 hover:bg-slate-100")}>
                <NavIcon name={i.icon} className={cx("h-4 w-4 shrink-0", active ? "text-indigo-600" : "text-slate-400")} />
                {i.label}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}
