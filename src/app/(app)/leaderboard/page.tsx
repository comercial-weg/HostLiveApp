import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { LeaderRow, canFreeze, filterQuery, leaderboardWithRising } from "@/lib/domain/analytics";
import { loadLookups } from "@/lib/domain/common";
import { isManagerial } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { todayWib, bulanPanjang } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, Table, Td, input, num, btn, cx } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { freezeAction } from "./actions";

export const dynamic = "force-dynamic";

const HOST_COMP: [string, string][] = [["gmv_jam", "Indeks GMV/jam"], ["gpm", "Indeks GPM"], ["konversi", "Indeks konversi"], ["kehadiran", "Ketepatan waktu"]];
const OP_COMP: [string, string][] = [["laporan_tepat", "Laporan tepat waktu"], ["lolos_verifikasi", "Lolos tanpa dikembalikan"], ["checklist", "Checklist lengkap"], ["kehadiran", "Ketepatan waktu"], ["gmv_jam", "Indeks GMV/jam"]];

function Board({ title, rows, comps, detail, me, minNote }: { title: string; rows: LeaderRow[]; comps: [string, string][]; detail: boolean; me: string; minNote: string }) {
  return (
    <Card title={title}>
      <Table head={["#", "Nama", "Skor", ...(detail ? comps.map((c) => c[1]) : []), "Jam / sesi", "Lencana"]} empty={!rows.length}>
        {rows.map((r) => (
          <tr key={r.user_id} className={cx(!r.memenuhi && "text-slate-400", r.user_id === me && "bg-indigo-50")}>
            <Td className="font-semibold">{r.peringkat || "-"}</Td>
            <Td>{r.nama}{r.user_id === me ? " (Anda)" : ""}</Td>
            <Td className="tabular-nums font-semibold">{num(r.skor, 1)}</Td>
            {detail && comps.map(([k]) => <Td key={k} className="tabular-nums">{num(r.komponen[k], 0)}</Td>)}
            <Td className="tabular-nums text-xs">{num(r.jam_live, 1)} jam · {r.sesi} sesi</Td>
            <Td>{r.badges.map((b) => <Badge key={b} tone="violet">{b}</Badge>)}{!r.memenuhi && <span className="text-xs">belum memenuhi syarat</span>}</Td>
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-xs text-slate-500">{minNote}</p>
    </Card>
  );
}

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("leaderboard");
  const bulan = /^\d{4}-\d{2}$/.test(sp.bulan ?? "") ? sp.bulan! : todayWib().slice(0, 7);
  const brand = sp.brand ?? "";
  const [L, snaps, settings] = await Promise.all([loadLookups(), all("leaderboard_snapshots"), getSettings()]);
  const frozen = snaps.filter((s) => s.periode === bulan && (s.brand_id || "") === brand);
  let data: { host: LeaderRow[]; op: LeaderRow[] };
  if (frozen.length) {
    const toRow = (s: (typeof frozen)[number]): LeaderRow => {
      const k = (s.komponen ?? {}) as Record<string, unknown>;
      return {
        user_id: s.user_id, nama: String(k.nama ?? L.userName(s.user_id)), peran: s.peran as "host" | "op", skor: s.skor ?? 0, peringkat: s.peringkat ?? 0,
        memenuhi: Boolean(k.memenuhi), komponen: k as Record<string, number | null>, badges: (k.badges as string[]) ?? [], jam_live: Number(k.jam_live ?? 0), sesi: Number(k.sesi ?? 0),
      };
    };
    const sort = (a: LeaderRow, b: LeaderRow) => (a.peringkat || 9999) - (b.peringkat || 9999) || b.skor - a.skor;
    data = { host: frozen.filter((s) => s.peran === "host").map(toRow).sort(sort), op: frozen.filter((s) => s.peran === "op").map(toRow).sort(sort) };
  } else {
    data = await leaderboardWithRising(bulan, brand);
  }
  const detail = isManagerial(u);
  const [y, m] = bulan.split("-").map(Number);
  const finished = bulan < todayWib().slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(Number(todayWib().slice(0, 4)), Number(todayWib().slice(5, 7)) - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leaderboard bulanan"
        desc={`${bulanPanjang(m)} ${y}${brand ? ` · ${L.brandName(brand)}` : " · gabungan semua brand"}. Skor memakai indeks terhadap rata-rata slot yang sama (100 = rata-rata), jadi jam sepi tidak dirugikan.`}
        actions={<a className={btn.secondary} href={`/api/analytics/leaderboard?${filterQuery({}, { bulan, ...(brand ? { brand } : {}) })}`}>Ekspor Excel</a>}
      />
      <form className="flex flex-wrap items-end gap-2 text-sm">
        <label>Bulan
          <select name="bulan" defaultValue={bulan} className={input}>
            {months.map((mm) => <option key={mm} value={mm}>{bulanPanjang(Number(mm.slice(5)))} {mm.slice(0, 4)}</option>)}
          </select>
        </label>
        <label>Brand
          <select name="brand" defaultValue={brand} className={input}>
            <option value="">Gabungan</option>
            {L.brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
          </select>
        </label>
        <button className="rounded-lg border border-slate-300 bg-white px-3 py-2">Tampilkan</button>
      </form>
      {frozen.length ? (
        <Alert tone="green">Leaderboard ini sudah dibekukan dan tidak berubah lagi.</Alert>
      ) : (
        <Alert tone="blue">
          Angka sementara, dihitung langsung dari laporan terverifikasi.
          {canFreeze(u) && finished && (
            <Form action={freezeAction} className="mt-2" confirm="Bekukan leaderboard bulan ini? Snapshot tidak bisa diubah.">
              <input type="hidden" name="bulan" value={bulan} />
              <input type="hidden" name="brand" value={brand} />
              <Submit kind="secondary">Bekukan leaderboard {bulan}</Submit>
            </Form>
          )}
        </Alert>
      )}
      <Board title="Host" rows={data.host} comps={HOST_COMP} detail={detail} me={u.id} minNote={`Syarat masuk: minimal ${settings.leaderboard_min_jam_host} jam live terverifikasi di bulan ini.`} />
      <Board title="OP (sesi ber-OP)" rows={data.op} comps={OP_COMP} detail={detail} me={u.id} minNote={`Syarat masuk: minimal ${settings.leaderboard_min_sesi_op} sesi di bulan ini.`} />
    </div>
  );
}
