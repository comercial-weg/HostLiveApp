import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { navFor } from "@/lib/nav";
import { where } from "@/lib/db";
import { ROLE_NAMES } from "@/lib/rbac";
import { logoutAction } from "./actions";
import { NavIcon, NavLinks } from "@/components/nav-links";

export const dynamic = "force-dynamic";
/** Beri waktu coba ulang saat Google Sheets kena batas kuota (Vercel memotong di 10 detik secara bawaan). */
export const maxDuration = 60;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser();
  const unread = (await where("notifications", (n) => n.user_id === u.id && n.kanal === "aplikasi" && n.status !== "dibaca")).length;
  const groups = navFor(u, unread);
  const mobile = groups.flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 5);
  return (
    <div className="min-h-screen lg:flex">
      <aside className="no-print hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="sticky top-0 flex h-screen flex-col">
          <Link prefetch={false} href="/" className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-600 text-sm font-bold text-white">HL</span>
            <span className="font-semibold">Host Live</span>
          </Link>
          <nav className="flex-1 overflow-y-auto px-3 py-3">
            <NavLinks groups={groups} />
          </nav>
          <div className="border-t border-slate-200 px-4 py-3 text-sm">
            <div className="font-medium">{u.nama}</div>
            <div className="text-xs text-slate-500">{u.roles.map((r) => ROLE_NAMES[r]).join(", ") || "Tanpa peran"}</div>
            <form action={logoutAction} className="mt-2">
              <button className="text-xs text-rose-600 hover:underline">Keluar</button>
            </form>
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <Link prefetch={false} href="/" className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-600 text-xs font-bold text-white">HL</span>
            <span className="font-semibold">Host Live</span>
          </Link>
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-lg border border-slate-200 px-3 py-1.5 text-sm">Menu{unread ? ` · ${unread}` : ""}</summary>
            <div className="absolute right-0 mt-2 max-h-[75vh] w-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
              <NavLinks groups={groups} />
              <div className="mt-2 border-t pt-2 text-xs text-slate-500">{u.nama}</div>
              <form action={logoutAction}>
                <button className="mt-1 text-xs text-rose-600">Keluar</button>
              </form>
            </div>
          </details>
        </header>
        <main className="mx-auto max-w-7xl px-4 pb-24 pt-5 lg:px-8 lg:pb-10">{children}</main>
        <nav className="no-print fixed inset-x-0 bottom-0 z-20 grid border-t border-slate-200 bg-white lg:hidden" style={{ gridTemplateColumns: `repeat(${mobile.length}, minmax(0,1fr))` }}>
          {mobile.map((i) => (
            <Link prefetch={false} key={i.href} href={i.href} className="flex flex-col items-center py-2 text-[11px] text-slate-600">
              <NavIcon name={i.icon} className="h-5 w-5" />
              <span className="mt-0.5 truncate">{i.label.replace(/ \(\d+\)$/, "")}</span>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
