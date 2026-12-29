import Link from "next/link";
import type { Grid, GridSlot } from "@/lib/domain/schedule-grid";
import { SLOT_KELAS } from "@/lib/domain/slot";
import { DropSlot } from "./_calendar";
import { ChipOrang, Ikon, LiveBadge, platformAksen } from "@/components/icons";
import { cx } from "@/components/ui";

/**
 * Tabel jadwal keseluruhan (Dokumen Revisi poin 10.4): header tanggal dan kolom sesi
 * tetap terlihat saat digeser (sticky), hari ini disorot, akhir pekan diarsir,
 * tanggal event ber-badge, chip nama berwarna, sel kosong garis putus-putus.
 */
/**
 * `meId` mengaktifkan mode jadwal personal (revisi poin 13): sel milik pengguna
 * ditandai "Saya", pasangan tugasnya tetap bernama, sel orang lain disamarkan
 * "Terisi", dan sel tidak bisa diklik ke halaman Koordinator.
 */
export function JadwalGrid({ grid, peran, cari, meId, editable }: { grid: Grid; peran: "" | "host" | "op"; cari: string; meId?: string; editable?: boolean }) {
  const { days, blocks } = grid;
  const colBg = (i: number) => (days[i].today ? "bg-soft" : days[i].weekend ? "bg-slate-50" : "");
  const showHost = peran !== "op";
  const showOp = peran !== "host";

  if (!blocks.length) return <p className="text-sm text-slate-500">Tidak ada slot pada filter ini.</p>;

  return (
    <div className="jadwal-grid -mx-4 max-h-[78vh] overflow-auto border-y border-slate-200 sm:mx-0 sm:rounded-lg sm:border print:max-h-none print:overflow-visible">
      <table className="w-full min-w-[960px] border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 top-0 z-30 w-20 border-b border-r border-slate-200 bg-white px-1.5 py-2 text-left font-semibold text-slate-600 sm:w-28 sm:px-2">Sesi</th>
            <th className="sticky top-0 z-20 w-8 border-b border-r border-slate-200 bg-white px-1 py-2 text-left font-semibold text-slate-600 sm:w-14"><span className="hidden sm:inline">Peran</span></th>
            {days.map((d) => (
              <th
                key={d.date}
                className={cx(
                  "sticky top-0 z-20 min-w-[112px] border-b border-r border-slate-200 px-2 py-1.5 text-left align-top font-semibold",
                  d.today ? "bg-primary text-on-primary" : d.weekend ? "bg-slate-100 text-slate-700" : "bg-white text-slate-700",
                )}
                aria-current={d.today ? "date" : undefined}
              >
                <div className="flex items-center justify-between gap-1">
                  <span>{d.hari}</span>
                  {d.today && <span className="rounded bg-white/20 px-1 text-[10px] font-bold uppercase">Hari ini</span>}
                </div>
                <div className={cx("text-[11px] font-normal", d.today ? "text-on-primary/80" : "text-slate-500")}>{d.label}</div>
                {d.event && (
                  <span className={cx("mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide", d.event.tone)} title={`${d.event.nama} · hari ke-${d.event.hariKe}`}>
                    {d.event.badge}{d.event.hariKe > 1 ? ` H${d.event.hariKe}` : ""}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        {blocks.map((b) => {
          const aksen = platformAksen(b.nama);
          return (
            <tbody key={b.platformId}>
              <tr>
                <th colSpan={2 + days.length} className="sticky left-0 border-b border-slate-200 bg-white p-0 text-left">
                  <div className={cx("sticky left-0 inline-flex items-center gap-2 px-2 py-1.5 text-xs font-bold uppercase tracking-wide")}>
                    <span className={cx("rounded px-2 py-0.5", aksen.chip)}>{b.nama}</span>
                    <span className="font-normal normal-case text-slate-400">{b.rows.length} jam sesi</span>
                  </div>
                </th>
              </tr>
              {b.rows.map((r, ri) => {
                const pembatas = r.khususEvent && !b.rows[ri - 1]?.khususEvent;
                const subRows = ([showHost && "host", showOp && r.adaOp && "op"].filter(Boolean) as ("host" | "op")[]);
                if (!subRows.length) return null;
                const evNames = [...new Set(days.filter((d) => d.event && r.cells[d.date]).map((d) => d.event!.badge))].join(" / ");
                return [
                  pembatas && (
                    <tr key={r.key + "-pembatas"}>
                      <th colSpan={2 + days.length} className="border-b border-slate-200 bg-slate-50 p-0 text-left">
                        <div className="sticky left-0 inline-block px-2 py-1 text-[11px] font-semibold text-slate-600">Sesi khusus event{evNames ? ` (${evNames})` : ""} · jam berbeda dari hari reguler</div>
                      </th>
                    </tr>
                  ),
                  ...subRows.map((sub, si) => (
                  <tr key={r.key + sub} className="group">
                    {si === 0 && (
                      <th
                        rowSpan={subRows.length}
                        className={cx("sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-1.5 py-1.5 text-left align-top text-[11px] font-semibold text-slate-800 sm:px-2 sm:text-xs", aksen.garis, "border-l-4")}
                      >
                        <div className="sm:whitespace-nowrap">{r.mulai}–<wbr />{r.selesai}</div>
                        {r.lintasMalam && <div className="mt-0.5 text-[10px] font-normal leading-tight text-violet-700">selesai dini hari berikutnya</div>}
                      </th>
                    )}
                    <td className={cx("border-b border-r border-slate-200 bg-white px-1 py-1.5 align-top text-[10px] font-semibold uppercase text-slate-500", si === 0 && subRows.length > 1 && "border-b-slate-100")}>
                      <span className="inline-flex items-center gap-0.5" title={sub.toUpperCase()}>{sub === "host" ? <Ikon.host className="h-3 w-3" aria-label="Host" /> : <Ikon.op className="h-3 w-3" aria-label="OP" />}<span className="hidden sm:inline">{sub}</span></span>
                    </td>
                    {days.map((d, i) => {
                      const cell = r.cells[d.date] ?? [];
                      return (
                        <td key={d.date} className={cx("border-b border-r border-slate-200 p-1 align-top", colBg(i), si === 0 && subRows.length > 1 && "border-b-slate-100")}>
                          {!cell.length ? (
                            <div className="h-full min-h-7 rounded bg-[repeating-linear-gradient(135deg,transparent,transparent_4px,rgb(226_232_240)_4px,rgb(226_232_240)_5px)]" title="Tidak ada sesi di jam ini pada tanggal ini" />
                          ) : (
                            <div className="space-y-1">
                              {cell.map((x) => {
                                if (meId) return <SelPersonal key={x.session.id} x={x} sub={sub} meId={meId} />;
                                const sel = <Sel key={x.session.id} x={x} sub={sub} cari={cari} />;
                                const butuh = sub === "host" && x.hosts.length < x.butuhHost && x.session.status !== "batal";
                                if (!editable || !butuh) return sel;
                                return (
                                  <DropSlot key={x.session.id} sessionId={x.session.id}>
                                    <label className="no-print mb-0.5 flex items-center gap-1 text-[10px] text-slate-500 max-md:hidden">
                                      <input type="checkbox" form="bulk-assign" name="session_ids" value={x.session.id} className="h-3.5 w-3.5 accent-link" /> pilih
                                    </label>
                                    {sel}
                                  </DropSlot>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  )),
                ];
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function Sel({ x, sub, cari }: { x: GridSlot; sub: "host" | "op"; cari: string }) {
  const people = sub === "host" ? x.hosts : x.ops;
  const butuh = sub === "host" ? x.butuhHost : x.butuhOp;
  const kurang = Math.max(0, butuh - people.length);
  const k = SLOT_KELAS[x.kelas];
  const tone =
    sub === "host"
      ? x.kelas === "kosong" ? "border-rose-400 bg-rose-50" : x.kelas === "tanpa_host" ? "border-amber-300 bg-amber-50" : "border-transparent"
      : "border-transparent";
  const redup = !!cari && !x.cocok;
  return (
    <Link
      prefetch={false}
      id={sub === "host" ? `sel-${x.session.id}` : undefined}
      href={`/jadwal/sesi/${x.session.id}`}
      className={cx("block scroll-mt-28 rounded border p-0.5 hover:border-link/40 hover:bg-soft target:ring-2 target:ring-link", tone, redup && "opacity-40")}
      title={`${k.label} — klik untuk detail, tugaskan, atau ganti`}
    >
      <div className="flex flex-wrap items-center gap-0.5">
        {sub === "host" && x.session.status === "berjalan" && <LiveBadge />}
        {people.map((p) => <ChipOrang key={p.assignmentId} nama={p.nama} seed={p.userId} peran={sub} porsi={p.porsi} bentrok={p.bentrok} sorot={p.cocok} baru={p.baru} />)}
        {Array.from({ length: kurang }, (_, i) =>
          sub === "host" ? (
            <span key={i} className={cx("inline-flex items-center gap-0.5 rounded-full border border-dashed px-2 py-0.5 text-[11px] font-semibold", x.kelas === "kosong" ? "border-rose-500 text-rose-700" : "border-amber-500 text-amber-800")}>
              {x.kelas === "kosong" && <Ikon.peringatan className="h-3 w-3" aria-hidden />}Kosong/TBA
            </span>
          ) : (
            <span key={i} className="inline-flex items-center rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[11px] text-slate-400">OP kosong</span>
          ),
        )}
        {sub === "op" && butuh === 0 && !people.length && <span className="px-1 text-[11px] text-slate-300">—</span>}
      </div>
      {sub === "host" && x.kelas === "kosong" && !x.session.keputusan_slot_kosong && <div className="mt-0.5 px-1 text-[10px] font-medium text-rose-700">belum ada keputusan</div>}
    </Link>
  );
}

function SelPersonal({ x, sub, meId }: { x: GridSlot; sub: "host" | "op"; meId: string }) {
  const people = sub === "host" ? x.hosts : x.ops;
  const butuh = sub === "host" ? x.butuhHost : x.butuhOp;
  const mine = [...x.hosts, ...x.ops].some((p) => p.userId === meId);
  const kurang = Math.max(0, butuh - people.length);
  return (
    <div className={cx("rounded border p-0.5", mine ? "border-link bg-soft" : "border-transparent")}>
      <div className="flex flex-wrap items-center gap-0.5">
        {people.map((p) =>
          p.userId === meId ? (
            <span key={p.assignmentId} className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-on-primary">Saya{p.porsi ? ` · ${p.porsi}j` : ""}</span>
          ) : mine ? (
            <Link key={p.assignmentId} prefetch={false} href={`/orang/${p.userId}`} className="hover:underline"><ChipOrang nama={p.nama} seed={p.userId} peran={sub} porsi={p.porsi} bentrok="" sorot={false} baru={false} /></Link>
          ) : (
            <span key={p.assignmentId} className="inline-flex items-center rounded-full bg-slate-200 px-2 py-0.5 text-[11px] text-slate-500">Terisi</span>
          ),
        )}
        {Array.from({ length: kurang }, (_, i) => (
          <span key={i} className="inline-flex items-center rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[11px] text-slate-500">{sub === "host" ? "Kosong/TBA" : "OP kosong"}</span>
        ))}
        {sub === "op" && butuh === 0 && !people.length && <span className="px-1 text-[11px] text-slate-300">—</span>}
      </div>
    </div>
  );
}

/** Legenda warna status (poin 3) untuk tabel. */
export function GridLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-5 rounded border border-slate-200 bg-white" />Lengkap / host terisi</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-5 rounded border border-amber-300 bg-amber-50" />Host kosong, OP ada</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-5 rounded border border-rose-400 bg-rose-50" />Kosong total (alert)</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-5 rounded border border-dashed border-slate-400" />Kosong/TBA</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-5 rounded bg-[repeating-linear-gradient(135deg,transparent,transparent_3px,rgb(203_213_225)_3px,rgb(203_213_225)_4px)]" />Tidak ada sesi</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-full outline outline-2 outline-rose-500" />Bentrok jadwal</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-5 rounded bg-primary" />Hari ini</span>
      <span className="inline-flex items-center gap-1"><span className="rounded bg-primary px-1 text-[9px] font-bold uppercase text-on-primary">baru</span>Ditugaskan setelah terbit</span>
    </div>
  );
}
