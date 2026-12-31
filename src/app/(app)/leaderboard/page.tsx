import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { LEADER_COMP_LABEL, LEADER_INDEKS, LeaderInfo, LeaderRow, LeaderWeights, canFreeze, filterQuery, leaderboardWithRising } from "@/lib/domain/analytics";
import { loadLookups } from "@/lib/domain/common";
import { can, canSeeBrand, hasRole, isManagerial } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { todayWib, bulanPanjang } from "@/lib/time";
import { Alert, Badge, Card, PageHeader, Table, Td, input, num, pct, rupiah, btn, cx } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { freezeAction } from "./actions";

export const dynamic = "force-dynamic";

const HOST_COMP = ["gmv_jam", "gpm", "konversi", "kehadiran", "kehadiran_jadwal", "laporan_lengkap"];
const OP_COMP = ["laporan_tepat", "lolos_verifikasi", "checklist", "kehadiran", "gmv_jam"];

const BADGES: [string, string][] = [
  ["Top GMV/jam", "GMV/jam tertinggi dibanding rata-rata platform, di antara host yang memenuhi syarat."],
  ["Paling Tepat Waktu", "Ketepatan waktu tertinggi (host & OP yang memenuhi syarat, di atas 0%)."],
  ["Rising Star", "Kenaikan skor terbesar dibanding bulan lalu (memenuhi syarat dua bulan berturut-turut)."],
];

function Weights({ w, label }: { w: Record<string, number>; label: string }) {
  const list = Object.entries(w).filter(([, v]) => v > 0);
  return (
    <div className="text-xs text-slate-600">
      <span className="font-medium text-slate-700">{label}:</span>{" "}
      {list.length ? list.map(([k, v]) => `${LEADER_COMP_LABEL[k] ?? k} ${num(v, 0)}${k === "qc" ? " (belum ada data)" : ""}`).join(" · ") : "-"}
    </div>
  );
}

/** Poin komponen + nilai mentahnya (% terhadap rata-rata platform, atau persentase). */
function Poin({ r, k, peran }: { r: LeaderRow; k: string; peran: "host" | "op" }) {
  if (peran === "op" || !r.nilai) return <>{num(r.komponen[k] ?? null, 0)}</>;
  const v = r.nilai[k];
  return (
    <>
      <span className="font-medium">{num(r.komponen[k] ?? null, 1)}</span>
      <span className="block text-[11px] text-slate-500">{v === null || v === undefined ? "-" : `${num(v, 0)}%${(LEADER_INDEKS as readonly string[]).includes(k) ? " dari rata-rata" : ""}`}</span>
    </>
  );
}

function Info({ i, peran }: { i?: LeaderInfo; peran: "host" | "op" }) {
  if (!i) return null;
  return peran === "host" ? (
    <>GMV {rupiah(i.gmv)} · GMV/jam {rupiah(i.gmv_jam)} · GMV/sesi {rupiah(i.gmv_sesi)} · CTR {pct(i.ctr, 1)} · CO {pct(i.co_rate, 1)} · ATV {rupiah(i.atv)}</>
  ) : (
    <>Laporan tepat {pct(i.laporan_tepat, 0)} · GMV/jam {rupiah(i.gmv_jam)}</>
  );
}

function Board({ title, peran, rows, comps, detail, me, minNote, weights }: { title: string; peran: "host" | "op"; rows: LeaderRow[]; comps: string[]; detail: boolean; me: string; minNote: string; weights: Record<string, number> }) {
  // Komponen host opsional (bobot 0) hanya tampil bila diaktifkan di Pengaturan.
  const BASE_HOST = ["gmv_jam", "gpm", "konversi", "kehadiran", "kehadiran_jadwal"];
  const shownComps = comps.filter((k) => peran === "op" || BASE_HOST.includes(k) || (weights[k] ?? 0) > 0);
  // Kolom poin host sudah memuat persentase kehadiran; kolom kehadiran terpisah tidak perlu.
  const hostPoin = detail && peran === "host";
  return (
    <Card title={title}>
      <Weights w={weights} label="Bobot skor" />
      {/* HP: kartu (Brief UI/UX F11) */}
      <ol className="mt-3 space-y-2 md:hidden">
        {rows.length === 0 && <p className="py-4 text-center text-sm text-slate-400">Belum ada data</p>}
        {rows.map((r) => (
          <li key={r.user_id} className={cx("rounded-xl border border-slate-200 p-3", r.user_id === me && "bg-soft", !r.memenuhi && "opacity-70")}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">{r.peringkat ? `${r.peringkat}. ` : ""}{r.nama}{r.user_id === me ? " (Anda)" : ""}</span>{r.estimasi ? <span className="ml-1 text-[11px] text-amber-700" title="Sesi multi-host: penjualan dibagi sesuai jam tiap host">· {r.estimasi} sesi estimasi</span> : null}{r.bagiRata ? <span className="ml-1 text-[11px] text-red-700" title="Tanpa porsi jam dan tanpa absen: dibagi rata sementara. Isi porsi jam di jadwal.">· {r.bagiRata} dibagi rata, perlu dicek</span> : null}
              <span className="text-lg font-semibold tabular-nums">{num(r.skor, 1)}</span>
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {num(r.jam_live, 1)} jam live terverifikasi · {num(r.info?.jam_hadir ?? 0, 1)} jam hadir · {r.sesi} sesi
            </div>
            {detail && <div className="mt-1 text-xs text-slate-600"><Info i={r.info} peran={peran} /></div>}
            <div className="mt-1 text-xs text-slate-600">
              Kehadiran {pct(r.info?.kehadiran ?? null, 0)} · terlambat {r.info?.terlambat ?? 0}× · tidak hadir {r.info?.tidak_hadir ?? 0}×
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {r.badges.map((b) => <Badge key={b} tone="violet">{b}</Badge>)}
              {!r.memenuhi && <span className="text-xs text-slate-500">belum memenuhi syarat</span>}
            </div>
          </li>
        ))}
      </ol>
      {/* Laptop: tabel */}
      <div className="mt-3 hidden md:block">
        <Table head={["#", "Nama", "Skor", ...(detail ? shownComps.map((c) => `${LEADER_COMP_LABEL[c] ?? c}${peran === "host" && weights[c] ? ` /${num(weights[c], 0)}` : ""}`) : []), "Jam live / hadir", "Sesi", ...(detail ? ["Kinerja"] : []), ...(hostPoin ? [] : ["Kehadiran"]), "Terlambat / tidak hadir", "Lencana"]} empty={!rows.length}>
          {rows.map((r) => (
            <tr key={r.user_id} className={cx(!r.memenuhi && "text-slate-400", r.user_id === me && "bg-soft")}>
              <Td className="font-semibold">{r.peringkat || "-"}</Td>
              <Td>{r.nama}{r.user_id === me ? " (Anda)" : ""}{r.estimasi ? <div className="text-[11px] text-amber-700" title="Sesi multi-host: penjualan dibagi sesuai jam tiap host">{r.estimasi} sesi estimasi</div> : null}{r.bagiRata ? <div className="text-[11px] text-red-700" title="Tanpa porsi jam dan tanpa absen: dibagi rata sementara. Isi porsi jam di jadwal.">{r.bagiRata} dibagi rata, perlu dicek</div> : null}</Td>
              <Td className="tabular-nums font-semibold">{num(r.skor, 1)}</Td>
              {detail && shownComps.map((k) => <Td key={k} className="tabular-nums"><Poin r={r} k={k} peran={peran} /></Td>)}
              <Td className="tabular-nums text-xs">{num(r.jam_live, 1)} / {num(r.info?.jam_hadir ?? 0, 1)} jam</Td>
              <Td className="tabular-nums">{r.sesi}</Td>
              {detail && <Td className="text-xs"><Info i={r.info} peran={peran} /></Td>}
              {!hostPoin && <Td className="tabular-nums">{pct(r.info?.kehadiran ?? null, 0)}</Td>}
              <Td className="tabular-nums text-xs">{r.info?.terlambat ?? 0}× / {r.info?.tidak_hadir ?? 0}×</Td>
              <Td>{r.badges.map((b) => <Badge key={b} tone="violet">{b}</Badge>)}{!r.memenuhi && <span className="text-xs">belum memenuhi syarat</span>}</Td>
            </tr>
          ))}
        </Table>
      </div>
      <p className="mt-2 text-xs text-slate-500">{minNote} Jam live = jam dari laporan terverifikasi (dipakai untuk skor); jam hadir = dari absensi.</p>
    </Card>
  );
}

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("leaderboard");
  const bulan = /^\d{4}-\d{2}$/.test(sp.bulan ?? "") ? sp.bulan! : todayWib().slice(0, 7);
  const brand = sp.brand ?? "";
  // L4: tampilan awal semua sesi; "reguler" menghitung ulang peringkat tanpa Payday dan Twindate.
  const reguler = sp.sesi === "reguler";
  const [L, snaps, settings] = await Promise.all([loadLookups(), all("leaderboard_snapshots"), getSettings()]);
  const frozen = reguler ? [] : snaps.filter((s) => s.periode === bulan && (s.brand_id || "") === brand);
  // Data langsung selalu dihitung untuk bobot dan kelengkapan data; dipakai juga bila belum dibekukan.
  const live = await leaderboardWithRising(bulan, brand, { reguler });
  let data: { host: LeaderRow[]; op: LeaderRow[] } = live;
  if (frozen.length) {
    const toRow = (s: (typeof frozen)[number]): LeaderRow => {
      const k = (s.komponen ?? {}) as Record<string, unknown>;
      return {
        user_id: s.user_id, nama: String(k.nama ?? L.userName(s.user_id)), peran: s.peran as "host" | "op", skor: s.skor ?? 0, peringkat: s.peringkat ?? 0,
        memenuhi: Boolean(k.memenuhi), komponen: k as Record<string, number | null>, badges: (k.badges as string[]) ?? [], jam_live: Number(k.jam_live ?? 0), sesi: Number(k.sesi ?? 0),
        info: (k.info as LeaderInfo | null) ?? undefined,
      };
    };
    const sort = (a: LeaderRow, b: LeaderRow) => (a.peringkat || 9999) - (b.peringkat || 9999) || b.skor - a.skor;
    data = { host: frozen.filter((s) => s.peran === "host").map(toRow).sort(sort), op: frozen.filter((s) => s.peran === "op").map(toRow).sort(sort) };
  }
  const weights: LeaderWeights = live.weights;
  // Rincian finansial (GMV, poin) hanya untuk brand dalam lingkup; peringkat gabungan tetap terlihat.
  const detail = isManagerial(u) && (u.brandIds === "all" || (!!brand && canSeeBrand(u, brand)));
  const [y, m] = bulan.split("-").map(Number);
  const finished = bulan < todayWib().slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(Number(todayWib().slice(0, 4)), Number(todayWib().slice(5, 7)) - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
  const lengkap = live.data;
  const canFix = hasRole(u, "super_admin", "koordinator", "manager");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leaderboard bulanan"
        desc={`${bulanPanjang(m)} ${y}${brand ? ` · ${L.brandName(brand)}` : " · gabungan semua brand"}. Semua sesi dan platform dalam satu leaderboard; nilai host dibandingkan dengan rata-rata platformnya. Satu sumber data dengan dashboard.`}
        actions={<a className={btn.secondary} href={`/api/analytics/leaderboard?${filterQuery({}, { bulan, ...(brand ? { brand } : {}), ...(reguler ? { sesi: "reguler" } : {}) })}`}>Ekspor Excel</a>}
      />
      <AutoForm action="/leaderboard" className="flex flex-wrap items-end gap-2 text-sm">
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
        <label>Sesi
          <select name="sesi" defaultValue={reguler ? "reguler" : ""} className={input}>
            <option value="">Semua sesi</option>
            <option value="reguler">Tanpa payday &amp; twindate</option>
          </select>
        </label>
        <noscript><button className="rounded-lg border border-slate-300 bg-white px-3 py-2">Tampilkan</button></noscript>
      </AutoForm>
      <p className="-mt-2 text-xs text-slate-500">
        {reguler
          ? `${live.sesi.dihitung} sesi reguler dihitung; ${live.sesi.event} sesi Payday/Twindate tidak dihitung.`
          : `${live.sesi.total} sesi, termasuk ${live.sesi.event} sesi Payday/Twindate.`}
      </p>

      {!frozen.length && lengkap.selesai > 0 && lengkap.terverifikasi < lengkap.selesai && (
        <Alert tone={lengkap.terverifikasi === 0 ? "amber" : "blue"}>
          {lengkap.terverifikasi === 0
            ? `${lengkap.selesai} sesi selesai bulan ini, belum ada laporan terverifikasi. Skor dan jam live masih 0 karena dihitung dari laporan terverifikasi, bukan karena host tidak live.`
            : `${lengkap.selesai - lengkap.terverifikasi} dari ${lengkap.selesai} sesi selesai belum punya laporan terverifikasi dan belum dihitung.`}
          {lengkap.menunggu > 0 && ` ${lengkap.menunggu} laporan menunggu verifikasi.`}
          {canFix && (
            <span className="mt-2 flex flex-wrap gap-2">
              <Link prefetch={false} href="/tracker" className={btn.small}>Buka Verifikasi</Link>
              <Link prefetch={false} href="/dashboard/impor" className={btn.small}>Impor Seller Center</Link>
            </span>
          )}
        </Alert>
      )}
      {reguler ? (
        <Alert tone="blue">Peringkat dihitung ulang dari sesi reguler saja. Leaderboard resmi (dan yang dibekukan) tetap memakai semua sesi.</Alert>
      ) : frozen.length ? (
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
      <Board title="Host" peran="host" rows={data.host} comps={HOST_COMP} detail={detail} me={u.id} weights={weights.host} minNote={`Syarat masuk: minimal ${settings.leaderboard_min_jam_host} jam live terverifikasi di bulan ini.`} />
      <Board title="OP (sesi ber-OP)" peran="op" rows={data.op} comps={OP_COMP} detail={detail} me={u.id} weights={weights.op} minNote={`Syarat masuk: minimal ${settings.leaderboard_min_sesi_op} sesi di bulan ini.`} />
      <Card title="Lencana dan cara skor dihitung">
        <ul className="space-y-1 text-sm">
          {BADGES.map(([b, d]) => <li key={b}><Badge tone="violet">{b}</Badge> <span className="text-slate-600">{d}</span></li>)}
        </ul>
        <p className="mt-2 text-xs text-slate-500">
          Host: GMV/jam, GPM (GMV per 1.000 penonton), dan konversi (pesanan per penonton) dibandingkan dulu dengan rata-rata platformnya, lalu digabung menurut jam live tiap platform.
          Poin = bobot × (nilai host ÷ rata-rata platform) ÷ 2, maksimal sebesar bobot; sama dengan rata-rata = setengah bobot.
          Ketepatan (dari sesi yang dihadiri), kehadiran (izin disetujui dan tukar jadwal resmi tidak dihitung), dan laporan lengkap = bobot × persentase.
          QC belum ada datanya, jadi skor dinormalkan ke 100 dari komponen lain. OP: rata-rata tertimbang komponen. Kinerja dan GMV hanya dari laporan terverifikasi; kedisiplinan dari absensi.
          {can(u, "master", "K") && <> Bobot dan syarat masuk diatur di <Link prefetch={false} href="/master/pengaturan" className="text-link underline">Pengaturan → Leaderboard</Link>.</>}
        </p>
      </Card>
    </div>
  );
}
