import { currentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { loadRaw, parseFilters, personStats, sessionRows, slotStats, viewMode } from "@/lib/domain/analytics";
import { r2, spObj, xlsxResponse } from "../_xlsx";

export async function GET(req: Request) {
  const u = await currentUser();
  if (!u || !can(u, "performa")) return new Response("Forbidden", { status: 403 });
  const f = parseFilters(spObj(req.url));
  const personal = viewMode(u) === "personal";
  const only = personal ? u.id : f.user;
  const raw = await loadRaw();
  const avg = slotStats(raw);
  const rows = sessionRows(u, raw, { ...f, user: "" }, avg);
  const stats = [...personStats(raw, rows, f, avg).values()].filter((p) => !only || p.user_id === only);
  const out = stats.map((p) => ({
    Nama: p.nama, Peran: p.peran.toUpperCase(), Sesi: p.sesi,
    "Jam terjadwal": r2(p.menit_terjadwal / 60, 1), "Jam aktual": r2(p.menit_aktual / 60, 1), "Jam live terverifikasi": r2(p.jam_live, 1),
    Views: p.views, "Penonton unik": p.penonton_unik, GMV: p.gmv, Pesanan: p.pesanan, "Item terjual": p.items,
    "GMV/jam": r2(p.gmv_jam, 0), GPM: r2(p.gpm, 0), Konversi: r2(p.konversi, 4), AOV: r2(p.aov, 0), "Indeks GMV/jam": r2(p.idx_gmv_jam, 0),
    "Kehadiran": r2(p.kehadiran, 3), "Ketepatan waktu": r2(p.ketepatan, 3), Terlambat: p.terlambat, "Menit terlambat": p.menit_terlambat,
    "Pulang awal": p.pulang_awal, "Tidak hadir": p.tidak_hadir, "Lupa check-out": p.lupa_checkout, Izin: p.izin, Sakit: p.sakit, Libur: p.libur,
    "Tukar shift": p.tukar_shift, "Laporan diisi": p.laporan_diisi, "Laporan tepat waktu": p.laporan_tepat, "Laporan dikembalikan": p.laporan_dikembalikan,
    "Checklist lengkap": p.checklist_lengkap, "Checklist wajib": p.checklist_wajib, "Jalur manual": p.manual,
  }));
  return xlsxResponse(out, "Per orang", `performa_${f.from}_${f.to}.xlsx`);
}
