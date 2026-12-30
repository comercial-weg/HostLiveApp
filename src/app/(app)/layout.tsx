import Link from "next/link";
import { cookies } from "next/headers";
import { Bell } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { bottomNavFor, navFor } from "@/lib/nav";
import { find, where } from "@/lib/db";
import { ROLE_NAMES } from "@/lib/rbac";
import { THEME_COOKIE, normalizeTheme } from "@/lib/theme";
import { logoutAction } from "./actions";
import { BottomNav, NavLinks } from "@/components/nav-links";
import { ThemeSync } from "@/components/theme-sync";

export const dynamic = "force-dynamic";
/** Beri waktu coba ulang saat Google Sheets kena batas kuota (Vercel memotong di 10 detik secara bawaan). */
export const maxDuration = 60;

function Logo({ small }: { small?: boolean }) {
  return (
    <span className={(small ? "h-7 w-7 text-xs" : "h-8 w-8 text-sm") + " grid shrink-0 place-items-center rounded-lg bg-primary font-bold text-on-primary"}>HL</span>
  );
}

/**
 * Kerangka aplikasi (Brief UI/UX bagian 4 & 14):
 * < 768 px  : satu kolom + bar bawah (maks. 5 menu sesuai peran), "Lainnya" membuka menu lengkap.
 * 768–1023  : sidebar ikon, tanpa bar bawah.
 * ≥ 1024 px : sidebar penuh.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser();
  const [unread, row] = await Promise.all([
    where("notifications", (n) => n.user_id === u.id && n.kanal === "aplikasi" && n.status !== "dibaca").then((x) => x.length),
    find("users", u.id).catch(() => null),
  ]);
  const groups = navFor(u, unread);
  const bottom = bottomNavFor(u, groups);
  const tema = normalizeTheme(row?.tema);
  const cookieTema = (await cookies()).get(THEME_COOKIE)?.value;
  const akun = (
    <div className="text-sm">
      <div className="truncate font-medium">{u.nama}</div>
      <div className="truncate text-xs text-slate-500">{u.roles.map((r) => ROLE_NAMES[r]).join(", ") || "Tanpa peran"}</div>
      <div className="mt-2 flex items-center gap-3 text-xs">
        <Link prefetch={false} href="/saya/tampilan" className="text-link hover:underline">Tampilan</Link>
        <form action={logoutAction}>
          <button className="text-rose-600 hover:underline">Keluar</button>
        </form>
      </div>
    </div>
  );
  return (
    <div className="min-h-screen md:flex">
      {row && cookieTema !== tema && <ThemeSync tema={tema} />}
      <aside className="no-print hidden shrink-0 border-r border-slate-200 bg-white md:block md:w-16 lg:w-64">
        <div className="sticky top-0 flex h-screen flex-col">
          <Link prefetch={false} href="/" className="flex items-center gap-2 border-b border-slate-200 px-4 py-4 md:max-lg:justify-center md:max-lg:px-0 lg:px-5">
            <Logo />
            <span className="font-semibold md:max-lg:sr-only">Host Live</span>
          </Link>
          <nav className="flex-1 overflow-y-auto px-2 py-3 lg:px-3" aria-label="Menu">
            <NavLinks groups={groups} />
          </nav>
          <div className="border-t border-slate-200 px-4 py-3 md:max-lg:hidden">{akun}</div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-2.5 backdrop-blur md:hidden">
          <Link prefetch={false} href="/" className="flex items-center gap-2">
            <Logo small />
            <span className="font-semibold">Host Live</span>
          </Link>
          <Link prefetch={false} href="/notifikasi" className="relative grid h-11 w-11 place-items-center rounded-full hover:bg-slate-100" aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : "Notifikasi"}>
            <Bell className="h-5 w-5 text-slate-600" aria-hidden />
            {unread > 0 && <span className="absolute right-1.5 top-1.5 min-w-[18px] rounded-full bg-rose-600 px-1 text-center text-[10px] font-bold leading-[18px] text-white">{unread > 99 ? "99+" : unread}</span>}
          </Link>
        </header>
        <main className="mx-auto max-w-[1440px] px-4 pb-28 pt-5 md:pb-10 lg:px-8">{children}</main>
        <BottomNav
          items={bottom}
          more={
            <div className="space-y-4">
              <NavLinks groups={groups} />
              <div className="border-t border-slate-100 pt-3">{akun}</div>
            </div>
          }
        />
      </div>
    </div>
  );
}
