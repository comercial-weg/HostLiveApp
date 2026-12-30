import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { isActiveAssignment, openSlotsFor } from "@/lib/domain/schedule";
import Link from "next/link";
import { addDays, fmtDate, fmtRange, mondayOf, todayWib } from "@/lib/time";
import { buildGrid } from "@/lib/domain/schedule-grid";
import { JadwalGrid } from "../../jadwal/_grid";
import { Alert, Badge, Card, PageHeader, StatusBadge, btn, chip, chipRow, cx } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { confirmAction, takeSlotAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function JadwalSayaPage({ searchParams }: { searchParams: Promise<{ minggu?: string; brand?: string }> }) {
  const u = await requireUser("jadwal", "O");
  const sp = await searchParams;
  const [L, sessions, assignments, weeks, open, campaigns] = await Promise.all([
    loadLookups(), all("live_sessions"), all("session_assignments"), all("schedule_weeks"), openSlotsFor(u.id), all("campaigns"),
  ]);
  const today = todayWib();
  // Tabel mingguan personal (revisi poin 13): hanya minggu yang sudah terbit.
  const monday = /^\d{4}-\d{2}-\d{2}$/.test(sp.minggu ?? "") ? mondayOf(sp.minggu!) : mondayOf(today);
  const weekRows = weeks.filter((w) => w.tgl_mulai_minggu === monday && w.status === "terbit");
  const myBrandIds = L.schedulableBrandsOf(u.id).filter((b) => weekRows.some((w) => w.brand_id === b));
  const brandId = myBrandIds.includes(sp.brand ?? "") ? sp.brand! : myBrandIds[0] ?? "";
  const week = weekRows.find((w) => w.brand_id === brandId);
  const weekSessions = week ? sessions.filter((s) => s.week_id === week.id && s.status !== "batal") : [];
  const rawGrid = week ? buildGrid({ L, monday, today, sessions: weekSessions, allSessions: sessions, assignments, campaigns }) : null;
  // Samarkan nama orang lain di server, kecuali pasangan pada sesi milik pengguna.
  const grid = rawGrid && {
    ...rawGrid,
    blocks: rawGrid.blocks.map((b) => ({
      ...b,
      rows: b.rows.map((r) => ({
        ...r,
        cells: Object.fromEntries(Object.entries(r.cells).map(([d, list]) => [d, list.map((x) => {
          const mine = [...x.hosts, ...x.ops].some((p) => p.userId === u.id);
          const mask = (ps: typeof x.hosts) => (mine ? ps : ps.map((p) => ({ ...p, nama: "", userId: "-", assignmentId: p.assignmentId })));
          return { ...x, hosts: mask(x.hosts), ops: mask(x.ops) };
        })])),
      })),
    })),
  };
  const until = addDays(today, 14);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const wMap = new Map(weeks.map((w) => [w.id, w]));
  const mine = assignments
    .filter((a) => a.user_id === u.id && isActiveAssignment(a))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .filter(({ s }) => s && s.status !== "batal" && s.tanggal >= today && s.tanggal <= until)
    // Host hanya melihat jadwal yang sudah terbit, kecuali slot yang ia ambil sendiri.
    .filter(({ s, a }) => wMap.get(s.week_id)?.status === "terbit" || a.created_by === u.id)
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));
  const byDate = new Map<string, typeof mine>();
  for (const m of mine) byDate.set(m.s.tanggal, [...(byDate.get(m.s.tanggal) ?? []), m]);
  const totalJam = mine.reduce((t, m) => t + (new Date(m.s.selesai_at).getTime() - new Date(m.s.mulai_at).getTime()) / 3_600_000, 0);

  return (
    <div className="mx-auto flex max-w-6xl flex-col">
      <PageHeader
        title="Jadwal Saya"
        desc={`14 hari ke depan · ${mine.length} sesi · ${totalJam.toLocaleString("id-ID")} jam`}
        actions={<a href="/api/schedule/ics" className={btn.secondary}>Tambah ke kalender (.ics)</a>}
      />
      {/* HP: daftar sesi saya lebih dulu; tabel minggu (padat) di bawahnya. */}
      <Card title="Tabel minggu" className="mb-4 max-md:order-last max-md:mt-5" actions={
        <div className="flex items-center gap-1 text-sm">
          <Link prefetch={false} className={btn.secondary} href={`/saya/jadwal?minggu=${addDays(monday, -7)}&brand=${brandId}`} aria-label="Minggu sebelumnya">‹</Link>
          <span className="px-1 tabular-nums">{fmtDate(monday)} – {fmtDate(addDays(monday, 6))}</span>
          <Link prefetch={false} className={btn.secondary} href={`/saya/jadwal?minggu=${addDays(monday, 7)}&brand=${brandId}`} aria-label="Minggu berikutnya">›</Link>
        </div>
      }>
        {myBrandIds.length > 1 && (
          <div className={cx("mb-3", chipRow)}>
            {myBrandIds.map((b) => <Link key={b} prefetch={false} href={`/saya/jadwal?minggu=${monday}&brand=${b}`} className={chip(b === brandId)}>{L.brandName(b)}</Link>)}
          </div>
        )}
        {!grid ? <p className="text-sm text-slate-500">Jadwal minggu ini belum terbit.</p> : (
          <>
            <p className="mb-2 text-xs text-slate-500">Sel bertanda <b>Saya</b> adalah tugas Anda, lengkap dengan nama pasangan. Sel orang lain hanya ditulis &ldquo;Terisi&rdquo;.</p>
            <div className="max-md:-mx-4"><JadwalGrid grid={grid} peran="" cari="" meId={u.id} /></div>
          </>
        )}
      </Card>
      {!mine.length && <Alert tone="blue">Belum ada jadwal terbit untuk 14 hari ke depan.</Alert>}
      <div className="space-y-3">
        {[...byDate.entries()].map(([date, list]) => (
          <Card key={date} title={fmtDate(date, true)}>
            <div className="divide-y divide-slate-100">
              {list.map(({ a, s }) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <div className="font-medium">{fmtRange(s.mulai_at, s.selesai_at)} · {L.brandName(s.brand_id)} · {L.platformName(s.platform_id)}</div>
                    <div className="text-xs text-slate-500">{L.studioName(s.studio_id)} · {a.peran.toUpperCase()}{s.campaign_id ? " · kampanye" : ""}</div>
                    {(() => {
                      const ps = assignments.filter((x) => x.session_id === s.id && x.user_id !== u.id && isActiveAssignment(x));
                      return ps.length ? (
                        <div className="text-xs text-slate-600">Bersama: {ps.map((x, i) => <span key={x.id}>{i > 0 && ", "}<Link prefetch={false} href={`/orang/${x.user_id}`} className="text-link hover:underline">{L.userName(x.user_id)}</Link> ({x.peran.toUpperCase()})</span>)}</div>
                      ) : null;
                    })()}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={a.status} />
                    {a.status === "dijadwalkan" && <ActionButton action={confirmAction} fields={{ id: a.id }}>Konfirmasi</ActionButton>}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
      {open.length > 0 && (
        <Card title={`Slot kosong yang bisa Anda ambil (${open.length})`} className="mt-5">
          <p className="mb-2 text-xs text-slate-500">Yang pertama mengambil dan lolos cek aturan langsung terisi, lalu dikonfirmasi Koordinator.</p>
          <div className="divide-y divide-slate-100">
            {open.map(({ session: s, peran, warnings }) => (
              <div key={s.id + peran} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <div className="font-medium">{fmtDate(s.tanggal)} {fmtRange(s.mulai_at, s.selesai_at)}</div>
                  <div className="text-xs text-slate-500">{L.brandName(s.brand_id)} · {L.platformName(s.platform_id)} · {peran.toUpperCase()}</div>
                  {warnings.map((w, i) => <div key={i} className="text-xs text-amber-700">⚠ {w.pesan}</div>)}
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="red">kosong</Badge>
                  <ActionButton action={takeSlotAction} fields={{ session_id: s.id, peran }} kind="primary">Ambil</ActionButton>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
