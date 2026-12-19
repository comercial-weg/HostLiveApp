import { all, find } from "@/lib/db";
import { Pdf, pdfResponse, rp, terbilang } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { fmtDate, todayWib, wibParts } from "@/lib/time";
import { JENIS_JAM_LABEL, REQ_JENIS_LABEL, formRows, jalurOf, loadCtx } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { HttpError, PERAN_TTD, handle, paymentUser } from "../../_lib";

/** Form Pengajuan Pembayaran Host & OP: satu baris per orang per tarif. */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const req = await find("payment_requests", id);
    if (!req) throw new HttpError(404, "Pengajuan tidak ditemukan");
    const u = await paymentUser(req.brand_id, req.id);
    const [items, approvals, c, s, period] = await Promise.all([
      all("payment_items"),
      all("payment_approvals"),
      loadCtx(),
      getSettings(),
      find("payment_periods", req.period_id),
    ]);
    const its = (items as Item[]).filter((i) => i.request_id === req.id && !i.batal);
    const rows = formRows(its, c, period);
    const total = rows.reduce((a, r) => a + r.nominal, 0);
    const pdf = new Pdf({ nomor: req.nomor_dokumen + (req.revisi ? ` Rev.${req.revisi}` : ""), landscape: true });
    await pdf.kop("FORM PENGAJUAN PEMBAYARAN HOST & OP", `${REQ_JENIS_LABEL[req.jenis] ?? req.jenis} · ${c.L.brandName(req.brand_id)}`);
    pdf.info([
      ["Nama pengaju", c.L.user.get(req.diajukan_oleh)?.nama_lengkap ?? "-"],
      ["Department", s.department_pengaju],
      ["Tanggal pengajuan", fmtDate(req.diajukan_at ? wibParts(req.diajukan_at).date : todayWib(), true)],
      ["Periode", period ? `${fmtDate(period.tgl_mulai)} – ${fmtDate(period.tgl_selesai)}` : "-"],
    ]);
    pdf.table(
      [
        { key: "no", label: "No", width: 3, align: "center" },
        { key: "tanggal", label: "Tanggal", width: 11 },
        { key: "nama", label: "Description", width: 14 },
        { key: "brand", label: "Brand/Division", width: 9 },
        { key: "peran", label: "Peran", width: 5, align: "center" },
        { key: "durasi", label: "Duration", width: 7, align: "right" },
        { key: "tarif", label: "Fee/Hour", width: 8, align: "right" },
        { key: "nominal", label: "Nominal", width: 9, align: "right" },
        { key: "notes", label: "Notes", width: 11 },
        { key: "rek", label: "Keterangan", width: 18 },
      ],
      rows.map((r, i) => ({
        no: i + 1,
        tanggal: r.tglMin === r.tglMax ? fmtDate(r.tglMin) : `${fmtDate(r.tglMin)} – ${fmtDate(r.tglMax)}`,
        nama: r.nama,
        brand: r.brand,
        peran: r.peran,
        durasi: r.jenis_jam === "transport" ? `${r.jam} hari` : r.jenis_jam === "penyesuaian" && !r.jam ? "-" : `${r.jam} jam`,
        tarif: r.tarif ? rp(r.tarif) : "-",
        nominal: rp(r.nominal),
        notes: r.notes || (JENIS_JAM_LABEL[r.jenis_jam] && r.jenis_jam !== "reguler" ? JENIS_JAM_LABEL[r.jenis_jam] : ""),
        rek: r.rekening,
      })),
      { totalRow: { no: "", tanggal: "", nama: "Total", brand: "", peran: "", durasi: "", tarif: "", nominal: rp(total), notes: "", rek: "Bukti terlampir" } },
    );
    pdf.text(`Total Pengajuan: ${rp(total)}`, { bold: true, size: 10 });
    pdf.text(`Terbilang: ${terbilang(total)}`, { size: 9 });
    pdf.doc.moveDown(1);
    const aps = approvals.filter((a) => a.request_id === req.id).sort((a, b) => (a.urutan ?? 0) - (b.urutan ?? 0));
    pdf.signatures(
      aps.map((a) => ({
        peran: PERAN_TTD[a.peran_ttd] ?? "Disetujui Oleh",
        nama: a.nama_snapshot,
        jabatan: a.jabatan_snapshot,
        waktu: a.keputusan ? a.waktu : undefined,
        keputusan: a.keputusan,
        jalur: jalurOf(a.jalur),
      })),
    );
    if (jalurOf(req.jalur_approval) === "basah") {
      pdf.doc.moveDown(0.5);
      pdf.text("Catatan: persetujuan yang bertanda \"TANDA TANGAN BASAH\" dilakukan di form cetak; hasil scan form bertanda tangan tersimpan di sistem pada pengajuan ini.", { size: 8 });
    }
    const buf = await pdf.finish({ jenis: "form_pembayaran", sumber_tabel: "payment_requests", sumber_id: req.id, actorId: u.id });
    return pdfResponse(buf, `${req.nomor_dokumen}.pdf`);
  });
}
