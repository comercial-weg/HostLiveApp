import { currentUser } from "@/lib/auth";
import { can, isManagerial } from "@/lib/rbac";
import { leaderboardWithRising } from "@/lib/domain/analytics";
import { todayWib } from "@/lib/time";
import { r2, spObj, xlsxResponse } from "../_xlsx";

export async function GET(req: Request) {
  const u = await currentUser();
  if (!u || !can(u, "leaderboard")) return new Response("Forbidden", { status: 403 });
  const sp = spObj(req.url);
  const bulan = /^\d{4}-\d{2}$/.test(sp.bulan ?? "") ? sp.bulan : todayWib().slice(0, 7);
  const lb = await leaderboardWithRising(bulan, sp.brand ?? "");
  const detail = isManagerial(u);
  const out = [...lb.host, ...lb.op].map((r) => ({
    Peran: r.peran.toUpperCase(), Peringkat: r.peringkat || "-", Nama: r.nama, Skor: r2(r.skor, 1), "Memenuhi syarat": r.memenuhi ? "ya" : "tidak",
    "Jam live": r2(r.jam_live, 1), Sesi: r.sesi, Lencana: r.badges.join(", "),
    ...(detail ? Object.fromEntries(Object.entries(r.komponen).map(([k, v]) => [k, r2(v, 1)])) : {}),
  }));
  return xlsxResponse(out, `Leaderboard ${bulan}`, `leaderboard_${bulan}${sp.brand ? "_" + sp.brand : ""}.xlsx`);
}
