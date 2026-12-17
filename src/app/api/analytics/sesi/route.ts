import { currentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { loadRaw, parseFilters, sessionRows, slotStats, viewMode } from "@/lib/domain/analytics";
import { fmtTime } from "@/lib/time";
import { r2, spObj, xlsxResponse } from "../_xlsx";

export async function GET(req: Request) {
  const u = await currentUser();
  if (!u || !can(u, "dashboard")) return new Response("Forbidden", { status: 403 });
  const f = parseFilters(spObj(req.url));
  if (viewMode(u) === "personal") f.user = u.id;
  const raw = await loadRaw();
  const L = raw.L;
  const rows = sessionRows(u, raw, f, slotStats(raw));
  const out = rows.map((x) => ({
    Tanggal: x.s.tanggal, Brand: L.brandName(x.s.brand_id), Platform: L.platformName(x.s.platform_id), Studio: L.studioName(x.s.studio_id),
    Jam: `${fmtTime(x.s.mulai_at)}-${fmtTime(x.s.selesai_at)}`,
    Host: x.hosts.map((h) => L.userName(h)).join(", "), OP: x.ops.map((h) => L.userName(h)).join(", "),
    "Status sesi": x.s.status, "Status laporan": x.r?.status ?? "belum_diisi",
    "Durasi (jam)": r2(x.m?.jam, 2), Views: x.verified ? x.r?.views : null, "Peak": x.verified ? x.r?.peak_viewers : null,
    Klik: x.verified ? x.r?.klik_produk : null, ATC: x.verified ? x.r?.add_to_cart : null, Pesanan: x.verified ? x.r?.pesanan : null,
    Pembeli: x.verified ? x.r?.pembeli : null, GMV: x.verified ? x.r?.gmv : null, "Biaya iklan": x.verified ? x.r?.biaya_iklan : null,
    "GMV/jam": r2(x.m?.gmv_jam, 0), GPM: r2(x.m?.gpm, 0), Konversi: r2(x.m?.konversi, 4), AOV: r2(x.m?.aov, 0), "Indeks slot": r2(x.m?.indeks_slot, 0), ROAS: r2(x.m?.roas, 2),
  }));
  return xlsxResponse(out, "Sesi", `sesi_${f.from}_${f.to}.xlsx`);
}
