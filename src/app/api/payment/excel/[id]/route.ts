import * as XLSX from "xlsx";
import { all, find } from "@/lib/db";
import { JENIS_JAM_LABEL, cleanKeterangan, formRows, itemMeta, loadCtx } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { HttpError, handle, paymentUser } from "../../_lib";

/** Ekspor Excel item satu pengajuan (rekap per orang per tarif + rincian item). */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const req = await find("payment_requests", id);
    if (!req) throw new HttpError(404, "Pengajuan tidak ditemukan");
    await paymentUser(req.brand_id, req.id);
    const [items, c, period] = await Promise.all([all("payment_items"), loadCtx(), find("payment_periods", req.period_id)]);
    const its = (items as Item[]).filter((i) => i.request_id === req.id && !i.batal);
    const rekap = formRows(its, c, period).map((r, i) => ({
      No: i + 1, "Tanggal mulai": r.tglMin, "Tanggal selesai": r.tglMax, Nama: r.nama, Brand: r.brand, Peran: r.peran,
      "Jenis jam": JENIS_JAM_LABEL[r.jenis_jam] ?? r.jenis_jam, Durasi: r.jam, Tarif: r.tarif, Nominal: r.nominal, Catatan: r.notes, Rekening: r.rekening,
    }));
    const detail = its.map((i) => {
      const m = itemMeta(i, c, period);
      const asg = i.assignment_id ? c.assignment.get(i.assignment_id) : undefined;
      const s = asg ? c.session.get(asg.session_id) : undefined;
      return {
        Tanggal: m.tanggal, Nama: c.L.user.get(i.user_id)?.nama_lengkap ?? "", Brand: c.L.brandName(m.brand_id),
        Platform: s ? c.L.platformName(s.platform_id) : "", "Jenis jam": i.jenis_jam, "Jam/hari": i.jam_atau_hari, Tarif: i.tarif,
        Nominal: i.nominal, Keterangan: cleanKeterangan(i.keterangan), "ID penugasan": i.assignment_id, "ID catatan": i.adjustment_id,
      };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rekap), "Rekap");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), "Rincian");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${req.nomor_dokumen.replace(/[^\w.-]+/g, "_")}.xlsx"`,
      },
    });
  });
}
