import Link from "next/link";
import { ChevronRight, Palette, CalendarCheck, Video, Trophy, Bell, TrendingUp, LogOut, type LucideIcon } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { find } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { ROLE_NAMES, can, isHostOrOp } from "@/lib/rbac";
import { THEMES, normalizeTheme } from "@/lib/theme";
import { Avatar } from "@/components/icons";
import { Card, PageHeader } from "@/components/ui";
import { logoutAction } from "../../actions";
import { Form, Submit } from "@/components/form";
import { saveMyFotoAction } from "./actions";

export const dynamic = "force-dynamic";

function Row({ href, icon: I, label, sub }: { href: string; icon: LucideIcon; label: string; sub?: string }) {
  return (
    <li>
      <Link prefetch={false} href={href} className="flex min-h-[52px] items-center gap-3 px-1 py-2 hover:bg-slate-50">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-soft text-link"><I className="h-5 w-5" aria-hidden /></span>
        <span className="flex-1">
          <span className="block text-[15px] font-medium">{label}</span>
          {sub && <span className="block text-xs text-slate-500">{sub}</span>}
        </span>
        <ChevronRight className="h-5 w-5 text-slate-400" aria-hidden />
      </Link>
    </li>
  );
}

/** Profil (bar bawah Host/OP): data akun sendiri dan menu yang tidak muat di bar bawah. */
export default async function ProfilPage() {
  const u = await requireUser();
  const [row, L] = await Promise.all([find("users", u.id), loadLookups()]);
  const p = L.profile.get(u.id);
  const worker = isHostOrOp(u);
  const tema = THEMES.find((t) => t.kode === normalizeTheme(row?.tema))!;
  const brands = L.brandsOf(u.id).map(L.brandName).join(", ");
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="Profil" />
      <Card>
        <div className="flex items-center gap-4">
          <Avatar nama={row?.nama_panggilan || u.nama} seed={u.id} foto={p?.foto_profil || undefined} size="lg" />
          <div className="min-w-0">
            <div className="truncate text-lg font-semibold">{row?.nama_lengkap ?? u.nama}</div>
            <div className="text-sm text-slate-500">{u.roles.map((r) => ROLE_NAMES[r]).join(", ")}</div>
            {brands && <div className="mt-1 text-xs text-slate-500">Brand: {brands}</div>}
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
          <div><dt className="text-xs text-slate-500">WhatsApp</dt><dd>{row?.no_wa || "-"}</dd></div>
          <div><dt className="text-xs text-slate-500">Email</dt><dd className="truncate">{row?.email || "-"}</dd></div>
          {p && <div><dt className="text-xs text-slate-500">Status kerja</dt><dd>{p.status_kerja === "inhouse" ? "In-house" : "Freelance"}</dd></div>}
        </dl>
        {p && (
          <Form action={saveMyFotoAction} resetOnSuccess className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <input type="file" name="foto" accept="image/*" required aria-label="Foto profil" className="min-w-0 flex-1 text-sm" />
            <Submit kind="secondary">{p.foto_profil ? "Ganti foto" : "Unggah foto"}</Submit>
          </Form>
        )}
        <p className="mt-3 text-xs text-slate-500">Perubahan nomor dan rekening diajukan ke Super Admin atau HR.</p>
      </Card>
      <Card>
        <ul className="divide-y divide-slate-100">
          <Row href="/saya/tampilan" icon={Palette} label="Tampilan" sub={`Tema: ${tema.nama}`} />
          {worker && <Row href="/sesi" icon={Video} label="Sesi & Absen" sub="Riwayat sesi, absen, dan laporan" />}
          {worker && <Row href="/ketersediaan" icon={CalendarCheck} label="Ketersediaan" sub="Jam yang bisa dijadwalkan" />}
          {can(u, "leaderboard") && <Row href="/leaderboard" icon={Trophy} label="Peringkat" />}
          {can(u, "dashboard") && <Row href="/dashboard" icon={TrendingUp} label={worker ? "Performa saya" : "Dashboard"} />}
          <Row href="/notifikasi" icon={Bell} label="Notifikasi" />
        </ul>
      </Card>
      <form action={logoutAction}>
        <button className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white font-medium text-rose-600 hover:bg-rose-50">
          <LogOut className="h-5 w-5" aria-hidden />Keluar
        </button>
      </form>
    </div>
  );
}
