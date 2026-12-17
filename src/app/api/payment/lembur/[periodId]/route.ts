import { all, find } from "@/lib/db";
import { Pdf, nextDocNumber, pdfResponse, rp } from "@/lib/pdf";
import { fmtDate, todayWib } from "@/lib/time";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { itemMeta, loadCtx } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { HttpError, handle, paymentUser } from "../../_lib";

/** Rekap lembur in-house untuk HR (bulanan). */
export function GET(_req: Request, ctx: { params: Promise<{ periodId: string }> }) {
  return handle(async () => {
    const { periodId } = await ctx.params;
    const u = await paymentUser();
    if (!hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr")) throw new HttpError(403, "Tidak punya akses");
    const p = await find("payment_periods", periodId);
    if (!p) throw new HttpError(404, "Periode tidak ditemukan");
    const [items, docs, c] = await Promise.all([all("payment_items"), all("generated_documents"), loadCtx()]);
    const its = (items as Item[]).filter((i) => i.period_id === p.id && !i.batal && (i.jenis_jam.startsWith("lembur") || i.jenis_jam === "penyesuaian"))
      .filter((i) => u.brandIds === "all" || canSeeBrand(u, itemMeta(i, c, p).brand_id));
    const map = new Map<string, { nama: string; tanggal: string; reg: number; add: number; lain: string; nominal: number }>();
    for (const i of its) {
      const t = itemMeta(i, c, p).tanggal;
      const k = `${i.user_id}|${t}`;
      const cur = map.get(k) ?? { nama: c.L.user.get(i.user_id)?.nama_lengkap ?? "-", tanggal: t, reg: 0, add: 0, lain: "", nominal: 0 };
      if (i.jenis_jam === "lembur_reguler") cur.reg += i.jam_atau_hari ?? 0;
      else if (i.jenis_jam === "lembur_additional") cur.add += i.jam_atau_hari ?? 0;
      else cur.lain = [cur.lain, i.keterangan].filter(Boolean).join("; ");
      cur.nominal += i.nominal ?? 0;
      map.set(k, cur);
    }
    const rows = [...map.values()].sort((a, b) => a.nama.localeCompare(b.nama) || a.tanggal.localeCompare(b.tanggal));
    const total = rows.reduce((a, r) => a + r.nominal, 0);
    const nomor = docs.find((d) => d.jenis === "rekap_lembur" && d.sumber_id === p.id)?.nomor ?? (await nextDocNumber("LEMBUR", todayWib()));
    const pdf = new Pdf({ nomor });
    await pdf.kop("REKAP LEMBUR IN-HOUSE", `Periode ${fmtDate(p.tgl_mulai)} – ${fmtDate(p.tgl_selesai)}`);
    pdf.table(
      [
        { key: "no", label: "No", width: 4, align: "center" },
        { key: "nama", label: "Nama", width: 22 },
        { key: "tanggal", label: "Tanggal", width: 12 },
        { key: "reg", label: "Jam lembur reguler", width: 12, align: "right" },
        { key: "add", label: "Jam lembur additional", width: 12, align: "right" },
        { key: "nominal", label: "Nominal", width: 14, align: "right" },
        { key: "lain", label: "Catatan", width: 18 },
      ],
      rows.map((r, i) => ({ no: i + 1, nama: r.nama, tanggal: fmtDate(r.tanggal), reg: r.reg ? Math.round(r.reg * 100) / 100 : "-", add: r.add ? Math.round(r.add * 100) / 100 : "-", nominal: rp(r.nominal), lain: r.lain.replace(/\s*⟨[^⟩]*⟩/g, "") })),
      { totalRow: { no: "", nama: "Total", tanggal: "", reg: "", add: "", nominal: rp(total), lain: "" } },
    );
    pdf.text("Lembur reguler dihitung per minggu (tanggal = Senin minggu tersebut) dari jam di atas batas mingguan.", { size: 8 });
    const buf = await pdf.finish({ jenis: "rekap_lembur", sumber_tabel: "payment_periods", sumber_id: p.id, actorId: u.id });
    return pdfResponse(buf, `rekap-lembur-${p.tgl_mulai}.pdf`);
  });
}
