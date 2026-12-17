import { all, find } from "@/lib/db";
import { Pdf, nextDocNumber, pdfResponse, rp, terbilang } from "@/lib/pdf";
import { fmtDate, todayWib } from "@/lib/time";
import { canSeeBrand } from "@/lib/rbac";
import { itemMeta, loadCtx } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { HttpError, handle, paymentUser } from "../../_lib";

/** Form pengajuan transport kampanye. */
export function GET(_req: Request, ctx: { params: Promise<{ periodId: string }> }) {
  return handle(async () => {
    const { periodId } = await ctx.params;
    const u = await paymentUser();
    const p = await find("payment_periods", periodId);
    if (!p) throw new HttpError(404, "Periode tidak ditemukan");
    const [items, docs, c] = await Promise.all([all("payment_items"), all("generated_documents"), loadCtx()]);
    const rows = (items as Item[])
      .filter((i) => i.period_id === p.id && !i.batal && i.jenis_jam === "transport")
      .map((i) => ({ i, m: itemMeta(i, c, p) }))
      .filter(({ m }) => u.brandIds === "all" || canSeeBrand(u, m.brand_id))
      .sort((a, b) => a.m.tanggal.localeCompare(b.m.tanggal));
    const total = rows.reduce((a, r) => a + (r.i.nominal ?? 0), 0);
    const nomor = docs.find((d) => d.jenis === "form_transport" && d.sumber_id === p.id)?.nomor ?? (await nextDocNumber("TRP", todayWib()));
    const pdf = new Pdf({ nomor });
    await pdf.kop("FORM PENGAJUAN TRANSPORT KAMPANYE", `Periode ${fmtDate(p.tgl_mulai)} – ${fmtDate(p.tgl_selesai)}`);
    pdf.table(
      [
        { key: "no", label: "No", width: 4, align: "center" },
        { key: "nama", label: "Nama", width: 24 },
        { key: "tanggal", label: "Tanggal kampanye", width: 14 },
        { key: "brand", label: "Brand", width: 14 },
        { key: "nominal", label: "Nominal", width: 12, align: "right" },
      ],
      rows.map(({ i, m }, idx) => ({ no: idx + 1, nama: c.L.user.get(i.user_id)?.nama_lengkap ?? "-", tanggal: fmtDate(m.tanggal), brand: c.L.brandName(m.brand_id), nominal: rp(i.nominal ?? 0) })),
      { totalRow: { no: "", nama: "Total", tanggal: "", brand: "", nominal: rp(total) } },
    );
    pdf.text(`Terbilang: ${terbilang(total)}`);
    const buf = await pdf.finish({ jenis: "form_transport", sumber_tabel: "payment_periods", sumber_id: p.id, actorId: u.id });
    return pdfResponse(buf, `transport-${p.tgl_mulai}.pdf`);
  });
}
