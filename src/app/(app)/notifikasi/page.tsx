import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { where } from "@/lib/db";
import { fmtDateTime } from "@/lib/time";
import { Card, PageHeader, btn, cx } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { markAllReadAction, markReadAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ semua?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const list = (await where("notifications", (n) => n.user_id === u.id && n.kanal === "aplikasi"))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const unread = list.filter((n) => n.status !== "dibaca");
  const shown = sp.semua ? list.slice(0, 300) : unread.length ? unread : list.slice(0, 30);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notifikasi"
        desc={`${unread.length} belum dibaca`}
        actions={
          <>
            <Link prefetch={false} href={sp.semua ? "/notifikasi" : "/notifikasi?semua=1"} className={btn.secondary}>{sp.semua ? "Belum dibaca" : "Semua riwayat"}</Link>
            {unread.length > 0 && <ActionButton action={markAllReadAction} fields={{}} kind="secondary">Tandai semua dibaca</ActionButton>}
          </>
        }
      />
      <Card>
        {shown.length === 0 && <p className="py-6 text-center text-sm text-slate-400">Tidak ada notifikasi.</p>}
        <ul className="divide-y divide-slate-100">
          {shown.map((n) => {
            const isUnread = n.status !== "dibaca";
            return (
              <li key={n.id} className={cx("flex items-start justify-between gap-3 py-3", isUnread && "")}>
                <div className="flex gap-3">
                  <span className={cx("mt-1.5 h-2 w-2 shrink-0 rounded-full", isUnread ? "bg-indigo-600" : "bg-transparent")} />
                  <div>
                    <div className={cx("text-sm", isUnread ? "font-semibold" : "text-slate-700")}>{n.judul}</div>
                    {n.isi && <div className="mt-0.5 text-sm text-slate-600">{n.isi}</div>}
                    <div className="mt-1 text-xs text-slate-400">{fmtDateTime(n.created_at)}</div>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {n.link && (isUnread ? (
                    <ActionButton action={markReadAction} fields={{ id: n.id, link: n.link }}>Buka</ActionButton>
                  ) : (
                    <Link prefetch={false} href={n.link} className={btn.small}>Buka</Link>
                  ))}
                  {isUnread && <ActionButton action={markReadAction} fields={{ id: n.id, link: "" }}>Dibaca</ActionButton>}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
