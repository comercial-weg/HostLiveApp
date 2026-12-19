import Link from "next/link";
import { Filters, PersonStats, filterQuery, leaderboard, loadRaw, personStats, previousPeriod, sessionRows, slotStats } from "@/lib/domain/analytics";
import { SessionUser } from "@/lib/rbac";
import { Alert, Card, Stat, num, pct, rupiah } from "@/components/ui";
import { BarList } from "@/components/charts";

type Fmt = "num" | "rp" | "pct" | "jam" | "idx" | "dec";
type RowDef = { group: string; label: string; get: (p: PersonStats) => number | null; fmt: Fmt; peran?: "host" | "op"; lowerBetter?: boolean };

const ROWS: RowDef[] = [
  { group: "Jam kerja", label: "Jumlah sesi", get: (p) => p.sesi, fmt: "num" },
  { group: "Jam kerja", label: "Jam terjadwal", get: (p) => p.menit_terjadwal / 60, fmt: "jam" },
  { group: "Jam kerja", label: "Jam aktual (absensi)", get: (p) => p.menit_aktual / 60, fmt: "jam" },
  { group: "Trafik", label: "Total views", get: (p) => p.views, fmt: "num" },
  { group: "Trafik", label: "Penonton unik", get: (p) => p.penonton_unik, fmt: "num" },
  { group: "Trafik", label: "Rata-rata peak penonton", get: (p) => p.peak_rata, fmt: "num" },
  { group: "Trafik", label: "Rata-rata penonton bersamaan", get: (p) => p.avg_concurrent_rata, fmt: "num" },
  { group: "Trafik", label: "Penonton per jam", get: (p) => p.penonton_jam, fmt: "num" },
  { group: "Trafik", label: "Daya tahan penonton", get: (p) => p.daya_tahan, fmt: "pct", peran: "host" },
  { group: "Trafik", label: "Komentar per 1.000 penonton", get: (p) => p.komentar_per_1000, fmt: "dec", peran: "host" },
  { group: "Trafik", label: "Follower per 1.000 penonton", get: (p) => p.follower_per_1000, fmt: "dec", peran: "host" },
  { group: "Penjualan", label: "GMV", get: (p) => p.gmv, fmt: "rp" },
  { group: "Penjualan", label: "Pesanan", get: (p) => p.pesanan, fmt: "num" },
  { group: "Penjualan", label: "Item terjual", get: (p) => p.items, fmt: "num" },
  { group: "Penjualan", label: "GMV per jam", get: (p) => p.gmv_jam, fmt: "rp" },
  { group: "Penjualan", label: "Pesanan per jam", get: (p) => p.pesanan_jam, fmt: "dec" },
  { group: "Penjualan", label: "GPM", get: (p) => p.gpm, fmt: "rp" },
  { group: "Penjualan", label: "Konversi", get: (p) => p.konversi, fmt: "pct" },
  { group: "Penjualan", label: "AOV", get: (p) => p.aov, fmt: "rp" },
  { group: "Penjualan", label: "Indeks GMV/jam (100 = rata-rata slot)", get: (p) => p.idx_gmv_jam, fmt: "idx" },
  { group: "Kedisiplinan", label: "Ketepatan waktu", get: (p) => p.ketepatan, fmt: "pct" },
  { group: "Kedisiplinan", label: "Kehadiran", get: (p) => p.kehadiran, fmt: "pct" },
  { group: "Kedisiplinan", label: "Jumlah terlambat", get: (p) => p.terlambat, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Total menit terlambat", get: (p) => p.menit_terlambat, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Pulang awal", get: (p) => p.pulang_awal, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Tidak hadir", get: (p) => p.tidak_hadir, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Lupa check-out", get: (p) => p.lupa_checkout, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Absen di luar lokasi", get: (p) => p.luar_lokasi, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Izin", get: (p) => p.izin, fmt: "num" },
  { group: "Kedisiplinan", label: "Sakit", get: (p) => p.sakit, fmt: "num" },
  { group: "Kedisiplinan", label: "Sakit tanpa surat", get: (p) => p.sakit_tanpa_surat, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Libur", get: (p) => p.libur, fmt: "num" },
  { group: "Kedisiplinan", label: "Izin mendadak (< H-1)", get: (p) => p.izin_mendadak, fmt: "num", lowerBetter: true },
  { group: "Kedisiplinan", label: "Tukar shift", get: (p) => p.tukar_shift, fmt: "num" },
  { group: "Kedisiplinan", label: "Ambil slot kosong / tambahan", get: (p) => p.ambil_slot, fmt: "num" },
  { group: "Kualitas kerja", label: "Laporan diisi", get: (p) => p.laporan_diisi, fmt: "num" },
  { group: "Kualitas kerja", label: "Laporan tepat waktu", get: (p) => (p.laporan_diisi ? p.laporan_tepat / p.laporan_diisi : null), fmt: "pct" },
  { group: "Kualitas kerja", label: "Laporan dikembalikan", get: (p) => p.laporan_dikembalikan, fmt: "num", lowerBetter: true },
  { group: "Kualitas kerja", label: "Laporan bertanda anomali", get: (p) => p.laporan_anomali, fmt: "num", lowerBetter: true },
  { group: "Kualitas kerja", label: "Checklist kesiapan lengkap", get: (p) => (p.checklist_wajib ? p.checklist_lengkap / p.checklist_wajib : null), fmt: "pct", peran: "op" },
  { group: "Kualitas kerja", label: "Kendala teknis dilaporkan", get: (p) => p.gangguan_dilaporkan, fmt: "num", peran: "op" },
  { group: "Kualitas kerja", label: "Peringatan dari platform", get: (p) => p.peringatan, fmt: "num", lowerBetter: true },
  { group: "Kualitas kerja", label: "Pemakaian jalur manual", get: (p) => p.manual, fmt: "num", lowerBetter: true },
  { group: "Pengembangan", label: "Sertifikat brand", get: (p) => p.sertifikat, fmt: "num" },
  { group: "Pengembangan", label: "Artikel wajib baca dikonfirmasi", get: (p) => p.artikel_dibaca, fmt: "num" },
];

function f(v: number | null, fmt: Fmt) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  switch (fmt) {
    case "rp": return rupiah(v);
    case "pct": return pct(v);
    case "jam": return num(v, 1) + " jam";
    case "idx": return num(v, 0);
    case "dec": return num(v, 2);
    default: return num(v, 0);
  }
}

function cmp(cur: number | null, ref: number | null, lowerBetter?: boolean) {
  if (cur === null || ref === null || !Number.isFinite(cur) || !Number.isFinite(ref) || cur === ref) return "text-slate-600";
  const better = lowerBetter ? cur < ref : cur > ref;
  return better ? "text-emerald-700" : "text-rose-700";
}

/** Rincian performa satu orang dibanding periode sebelumnya dan median tim (tanpa data fee). */
export async function PersonView({ viewer, userId, f: filters }: { viewer: SessionUser; userId: string; f: Filters }) {
  const raw = await loadRaw();
  const avg = slotStats(raw);
  const base: Filters = { ...filters, user: "" };
  const rows = sessionRows(viewer, raw, base, avg);
  const stats = personStats(raw, rows, base, avg);
  const prev = previousPeriod(base);
  const prevStats = personStats(raw, sessionRows(viewer, raw, prev, avg), prev, avg);
  const me = stats.get(userId);
  const L = raw.L;
  if (!me) {
    return <Alert tone="blue">Belum ada sesi untuk {L.userName(userId)} di periode dan filter ini.</Alert>;
  }
  const before = prevStats.get(userId);
  const bulan = filters.to.slice(0, 7);
  const lb = await leaderboard(bulan, "", raw);
  const pos = (me.peran === "host" ? lb.host : lb.op).find((x) => x.user_id === userId);
  const groups = [...new Set(ROWS.map((r) => r.group))];
  const medOf = (r: RowDef) => {
    const vals = [...stats.values()].filter((p) => p.peran === me.peran).map((p) => r.get(p));
    const v = vals.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Jam live terverifikasi" value={num(me.jam_live, 1)} sub={`Median tim ${num(medOf(ROWS[2]) ?? null, 1)} jam aktual`} href={`/dashboard/sesi?${filterQuery(base, { user: userId })}`} />
        <Stat label="GMV per jam" value={rupiah(me.gmv_jam)} sub={`Indeks slot ${num(me.idx_gmv_jam, 0)}`} />
        <Stat label="Ketepatan waktu" value={pct(me.ketepatan)} sub={`${me.terlambat}× terlambat · ${me.tidak_hadir}× tidak hadir`} />
        <Stat label={`Leaderboard ${bulan}`} value={pos?.peringkat ? `#${pos.peringkat}` : "-"} sub={pos ? (pos.memenuhi ? `Skor ${num(pos.skor, 1)}${pos.badges.length ? " · " + pos.badges.join(", ") : ""}` : "Belum memenuhi syarat minimal") : "Belum ada data"} href="/leaderboard" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Rincian performa" className="lg:col-span-2">
          <div className="-mx-4 overflow-x-auto sm:mx-0">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-3 py-2 font-medium">Metrik</th>
                  <th className="px-3 py-2 text-right font-medium">Periode ini</th>
                  <th className="px-3 py-2 text-right font-medium">Periode lalu</th>
                  <th className="px-3 py-2 text-right font-medium">Median tim ({me.peran.toUpperCase()})</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g} className="divide-y divide-slate-100">
                  <tr><td colSpan={4} className="bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-600">{g}</td></tr>
                  {ROWS.filter((r) => r.group === g && (!r.peran || r.peran === me.peran)).map((r) => {
                    const cur = r.get(me);
                    const pv = before ? r.get(before) : null;
                    const md = medOf(r);
                    return (
                      <tr key={r.label}>
                        <td className="px-3 py-1.5">{r.label}</td>
                        <td className={`px-3 py-1.5 text-right font-medium tabular-nums ${cmp(cur, md, r.lowerBetter)}`}>{f(cur, r.fmt)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{f(pv, r.fmt)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{f(md, r.fmt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-400">Warna hijau/merah membandingkan dengan median tim. Angka penjualan hanya dari laporan terverifikasi.</p>
        </Card>
        <div className="space-y-4">
          <Card title="Jam per brand">
            <BarList items={Object.entries(me.jam_per_brand).map(([b, h]) => ({ label: L.brandName(b), value: h }))} format={(n) => num(n, 1) + " jam"} />
          </Card>
          <Card title="Sebaran waktu">
            <BarList items={[["Pagi", me.jam_per_waktu.pagi], ["Siang", me.jam_per_waktu.siang], ["Malam", me.jam_per_waktu.malam], ["Tengah malam", me.jam_per_waktu.tengah_malam]].map(([l, v]) => ({ label: l as string, value: v as number }))} format={(n) => num(n, 1) + " jam"} />
          </Card>
          {me.peran === "host" && (
            <Card title="Produk terlaris yang dibawakan">
              <BarList items={me.produk_terlaris.map((p) => ({ label: p.nama, value: p.qty }))} format={(n) => num(n) + " pcs"} />
            </Card>
          )}
          <Card title="Sesi terbaik & terburuk">
            <ul className="space-y-1 text-sm">
              <li>Terbaik: {me.sesi_terbaik ? <Link prefetch={false} className="text-indigo-700 hover:underline" href={`/sesi/${me.sesi_terbaik.id}/laporan`}>{rupiah(me.sesi_terbaik.gmv_jam)}/jam · indeks {num(me.sesi_terbaik.idx, 0)}</Link> : "-"}</li>
              <li>Terburuk: {me.sesi_terburuk ? <Link prefetch={false} className="text-indigo-700 hover:underline" href={`/sesi/${me.sesi_terburuk.id}/laporan`}>{rupiah(me.sesi_terburuk.gmv_jam)}/jam · indeks {num(me.sesi_terburuk.idx, 0)}</Link> : "-"}</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
