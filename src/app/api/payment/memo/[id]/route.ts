import { all, find } from "@/lib/db";
import { Pdf, pdfResponse, rp, terbilang } from "@/lib/pdf";
import { getSettings } from "@/lib/settings";
import { fmtDate, todayWib } from "@/lib/time";
import { formatNomor } from "@/lib/domain/common";
import { formRows, loadCtx, signatoryChain } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { HttpError, PERAN_TTD, handle, paymentUser } from "../../_lib";

/** Internal Memo pengajuan petty cash untuk fee freelance. */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const req = await find("payment_requests", id);
    if (!req) throw new HttpError(404, "Pengajuan tidak ditemukan");
    const u = await paymentUser(req.brand_id, req.id);
    const [items, docs, c, s, period] = await Promise.all([all("payment_items"), all("generated_documents"), loadCtx(), getSettings(), find("payment_periods", req.period_id)]);
    const brand = c.L.brandName(req.brand_id);
    const prev = docs.find((d) => d.jenis === "internal_memo" && d.sumber_id === req.id);
    const nomor = prev?.nomor ?? formatNomor(s.format_nomor_memo, docs.filter((d) => d.jenis === "internal_memo").map((d) => d.nomor), { brand, date: todayWib() });
    const its = (items as Item[]).filter((i) => i.request_id === req.id && !i.batal);
    const rows = formRows(its, c, period);
    const total = rows.reduce((a, r) => a + r.nominal, 0);
    const periode = period ? `${fmtDate(period.tgl_mulai)} – ${fmtDate(period.tgl_selesai)}` : "-";

    const pdf = new Pdf({ nomor });
    await pdf.kop("INTERNAL MEMO");
    pdf.info([
      ["Nomor", nomor],
      ["Perihal", `Pengajuan Petty Cash untuk Pembayaran Fee Freelance Host Live ${brand}`],
      ["Kepada Yth.", "Tim Finance and Accounting"],
      ["Referensi", `${req.nomor_dokumen}${req.revisi ? ` Rev.${req.revisi}` : ""}`],
    ]);
    pdf.text("Dengan hormat,");
    pdf.doc.moveDown(0.5);
    pdf.text(
      `Bersama ini kami mengajukan petty cash untuk pembayaran fee freelance host dan operator live ${brand} periode operasional ${periode}, dengan total keseluruhan sebesar ${rp(total)} (${terbilang(total)}).`,
    );
    pdf.doc.moveDown(0.5);
    pdf.text("Rincian per orang beserta rekening terlampir. Seluruh angka dihitung sistem dari sesi dengan absensi valid dan laporan live terverifikasi. Kami bertanggung jawab atas penggunaan dana ini dan akan melampirkan bukti transfer setelah pembayaran dilakukan.");
    pdf.doc.moveDown(0.5);
    pdf.text("Demikian memo ini kami sampaikan. Atas perhatian dan kerja samanya kami ucapkan terima kasih.");
    pdf.doc.moveDown(1);
    pdf.text(`${(s as Record<string, string>).kota_dokumen || "Jakarta"}, ${fmtDate(todayWib(), true)}`);
    pdf.doc.moveDown(0.5);
    const chain = await signatoryChain("internal_memo", req.brand_id);
    pdf.signatures(chain.map((x) => ({ peran: PERAN_TTD[x.peran_ttd] ?? "Disetujui Oleh", nama: x.nama, jabatan: x.jabatan })));

    pdf.doc.addPage();
    pdf.doc.y = pdf.doc.page.margins.top;
    pdf.text(`Lampiran ${nomor} — Rekap per orang`, { bold: true, size: 11 });
    pdf.doc.moveDown(0.5);
    const per = new Map<string, { nama: string; jam: number; total: number; rek: string }>();
    for (const r of rows) {
      const cur = per.get(r.user_id) ?? { nama: r.nama, jam: 0, total: 0, rek: r.rekening };
      if (r.jenis_jam !== "transport") cur.jam += r.jam;
      cur.total += r.nominal;
      per.set(r.user_id, cur);
    }
    pdf.table(
      [
        { key: "no", label: "No", width: 4, align: "center" },
        { key: "nama", label: "Nama", width: 22 },
        { key: "jam", label: "Jam", width: 8, align: "right" },
        { key: "total", label: "Total", width: 14, align: "right" },
        { key: "rek", label: "Rekening", width: 32 },
      ],
      [...per.values()].map((p, i) => ({ no: i + 1, nama: p.nama, jam: Math.round(p.jam * 100) / 100, total: rp(p.total), rek: p.rek })),
      { totalRow: { no: "", nama: "Total", jam: "", total: rp(total), rek: "" } },
    );
    const buf = await pdf.finish({ jenis: "internal_memo", sumber_tabel: "payment_requests", sumber_id: req.id, actorId: u.id });
    return pdfResponse(buf, `memo-${nomor}.pdf`);
  });
}
