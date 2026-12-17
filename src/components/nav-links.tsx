"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavItem } from "@/lib/nav";
import { cx } from "./ui";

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
              <Link key={i.href} href={i.href} className={cx("flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm", active ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-700 hover:bg-slate-100")}>
                <span className="w-5 text-center">{i.icon}</span>
                {i.label}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}
