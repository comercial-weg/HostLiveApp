import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { isActiveAssignment, openSlotsFor } from "@/lib/domain/schedule";
import { addDays, fmtDate, fmtRange, todayWib } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, StatusBadge, btn } from "@/components/ui";
import { ActionButton } from "@/components/form";
import { confirmAction, takeSlotAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function JadwalSayaPage() {
  const u = await requireUser("jadwal", "O");
  const [L, sessions, assignments, weeks, open] = await Promise.all([
    loadLookups(), all("live_sessions"), all("session_assignments"), all("schedule_weeks"), openSlotsFor(u.id),
  ]);
  const today = todayWib();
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
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Jadwal Saya"
        desc={`14 hari ke depan · ${mine.length} sesi · ${totalJam.toLocaleString("id-ID")} jam`}
        actions={<a href="/api/schedule/ics" className={btn.secondary}>📅 Tambah ke Google Calendar (.ics)</a>}
      />
      {!mine.length && <Alert tone="blue">Belum ada jadwal terbit untuk 14 hari ke depan.</Alert>}
      <div className="space-y-3">
        {[...byDate.entries()].map(([date, list]) => (
          <Card key={date} title={fmtDate(date, true)}>
            <div className="divide-y divide-slate-100">
              {list.map(({ a, s }) => (
                <div key={a.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">{fmtRange(s.mulai_at, s.selesai_at)} · {L.brandName(s.brand_id)} · {L.platformName(s.platform_id)}</div>
                    <div className="text-xs text-slate-500">{L.studioName(s.studio_id)} · {a.peran.toUpperCase()}{s.campaign_id ? " · kampanye" : ""}</div>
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
              <div key={s.id + peran} className="flex items-center justify-between gap-2 py-2">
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
