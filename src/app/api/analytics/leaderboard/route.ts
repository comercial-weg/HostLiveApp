import { currentUser } from "@/lib/auth";
import { can, canSeeBrand, isManagerial } from "@/lib/rbac";
import { leaderboardWithRising } from "@/lib/domain/analytics";
import { todayWib } from "@/lib/time";
import { r2, spObj, xlsxResponse } from "../_xlsx";

export async function GET(req: Request) {
  const u = await currentUser();
  if (!u || !can(u, "leaderboard")) return new Response("Forbidden", { status: 403 });
  const sp = spObj(req.url);
  const bulan = /^\d{4}-\d{2}$/.test(sp.bulan ?? "") ? sp.bulan : todayWib().slice(0, 7);
  const reguler = sp.sesi === "reguler";
  const lb = await leaderboardWithRising(bulan, sp.brand ?? "", { reguler });
  const detail = isManagerial(u) && (u.brandIds === "all" || (!!sp.brand && canSeeBrand(u, sp.brand)));
  const out = [...lb.host, ...lb.op].map((r) => ({
    Peran: r.peran.toUpperCase(), Peringkat: r.peringkat || "-", Nama: r.nama, Skor: r2(r.skor, 1), "Memenuhi syarat": r.memenuhi ? "ya" : "tidak",
    "Jam live": r2(r.jam_live, 1), "Jam hadir": r2(r.info?.jam_hadir ?? 0, 1), Sesi: r.sesi, Lencana: r.badges.join(", "),
    "Kehadiran %": r2((r.info?.kehadiran ?? null) === null ? null : r.info!.kehadiran! * 100, 0), Terlambat: r.info?.terlambat ?? 0, "Tidak hadir": r.info?.tidak_hadir ?? 0,
    ...(detail
      ? {
          GMV: r.info?.gmv ?? 0, "GMV/jam": r2(r.info?.gmv_jam ?? null, 0), "GMV/sesi": r2(r.info?.gmv_sesi ?? null, 0),
          "CTR %": r2((r.info?.ctr ?? null) === null ? null : r.info!.ctr! * 100, 2), "CO Rate %": r2((r.info?.co_rate ?? null) === null ? null : r.info!.co_rate! * 100, 2), ATV: r2(r.info?.atv ?? null, 0),
          ...Object.fromEntries(Object.entries(r.komponen).map(([k, v]) => [`poin ${k}`, r2(v, 1)])),
          ...Object.fromEntries(Object.entries(r.nilai ?? {}).map(([k, v]) => [`nilai ${k} %`, r2(v, 0)])),
        }
      : {}),
  }));
  return xlsxResponse(out, `Leaderboard ${bulan}`, `leaderboard_${bulan}${sp.brand ? "_" + sp.brand : ""}${reguler ? "_reguler" : ""}.xlsx`);
}
