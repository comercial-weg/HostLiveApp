"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { NavItem } from "@/lib/nav";
import { cx } from "./ui";
import {
  Home, Bell, CalendarDays, LayoutGrid, CalendarCheck, FileSignature, Video, Clock, Activity, TrendingUp, Trophy,
  NotebookPen, Banknote, Wallet, Database, Package, ScrollText, Circle, Sun, User, ClipboardList, CircleCheck, Inbox, Menu, X,
  Users, FileText, BadgePercent, UserCheck, History, Receipt, Bus, Calculator, PiggyBank, Lock,
  type LucideIcon,
} from "lucide-react";

export const NAV_ICONS: Record<string, LucideIcon> = {
  beranda: Home, notifikasi: Bell, jadwal: CalendarDays, susun: LayoutGrid, ketersediaan: CalendarCheck, pengajuan: FileSignature,
  sesi: Video, absensi: Clock, tracker: Activity, dashboard: TrendingUp, leaderboard: Trophy, catatan: NotebookPen,
  pembayaran: Banknote, fee: Wallet, master: Database, produk: Package, audit: ScrollText,
  harisaya: Sun, profil: User, laporan: ClipboardList, verifikasi: CircleCheck, approval: Inbox, lainnya: Menu,
  host: Users, kontrak: FileText, tier: BadgePercent, kehadiran: UserCheck, riwayat: History, slip: Receipt, transport: Bus, roas: Calculator, gaji: PiggyBank, kunci: Lock,
};

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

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
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 md:max-lg:sr-only">{g.group}</div>
          {g.items.map((i) => {
            const active = isActive(path, i.href);
            return (
              <Link prefetch={false} key={i.href} href={i.href} title={i.label} aria-current={active ? "page" : undefined} className={cx("flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm md:max-lg:justify-center md:max-lg:py-2", active ? "bg-soft font-medium text-link" : "text-slate-700 hover:bg-slate-100")}>
                <NavIcon name={i.icon} className={cx("h-4 w-4 shrink-0 md:max-lg:h-5 md:max-lg:w-5", active ? "text-link" : "text-slate-400")} />
                <span className="md:max-lg:sr-only">{i.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * Bar bawah HP (Brief UI/UX bagian 4 & 5): maksimal 5 menu, ikon + label,
 * menu aktif bergaris lebih tebal dan berwarna utama. "Lainnya" membuka
 * lembar menu lengkap dari bawah.
 */
export function BottomNav({ items, more }: { items: NavItem[]; more: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  return (
    <>
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-30 grid border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0,1fr))` }}
        aria-label="Menu utama"
      >
        {items.map((i) => {
          const I = NAV_ICONS[i.icon] ?? Circle;
          if (i.href === "#lainnya") {
            return (
              <button key={i.href} type="button" onClick={() => setOpen(true)} className={cx("flex min-h-[52px] flex-col items-center justify-center text-[11px]", open ? "font-semibold text-link" : "text-slate-600")} aria-expanded={open}>
                <I className="h-5 w-5" strokeWidth={open ? 2.5 : 2} aria-hidden />
                <span className="mt-0.5">{i.label}</span>
              </button>
            );
          }
          const active = isActive(path, i.href);
          return (
            <Link prefetch={false} key={i.href} href={i.href} aria-current={active ? "page" : undefined} className={cx("flex min-h-[52px] flex-col items-center justify-center text-[11px]", active ? "font-semibold text-link" : "text-slate-600")}>
              <I className="h-5 w-5" strokeWidth={active ? 2.5 : 2} aria-hidden />
              <span className="mt-0.5 truncate">{i.label}</span>
            </Link>
          );
        })}
      </nav>
      {open && (
        <div className="no-print fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu lainnya">
          <button type="button" className="absolute inset-0 bg-slate-900/40" aria-label="Tutup menu" onClick={() => setOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">Menu</span>
              <button type="button" onClick={() => setOpen(false)} className="grid h-11 w-11 place-items-center rounded-full hover:bg-slate-100" aria-label="Tutup">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            {more}
          </div>
        </div>
      )}
    </>
  );
}
