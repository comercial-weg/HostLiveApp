import { decrypt } from "@/lib/crypto";
import { find } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { Pdf, pdfResponse, rp } from "@/lib/pdf";
import { fmtDate, fmtDateTime, fmtRange } from "@/lib/time";
import { can, canSeeBrand, ownOnly } from "@/lib/rbac";
import { loadLookups } from "@/lib/domain/common";
import { adjustmentBrand, jenisLabel, parseAlasan } from "@/lib/domain/adjustment";
import { HttpError, handle } from "../../_lib";

/** Berita acara penyesuaian (M9). */
export function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await ctx.params;
    const u = await currentUser();
    if (!u) throw new HttpError(401, "Silakan login");
    if (!can(u, "adjustment")) throw new HttpError(403, "Tidak punya akses");
    const a = await find("adjustments", id);
    if (!a) throw new HttpError(404, "Catatan tidak ditemukan");
    const L = await loadLookups();
    const brand = await adjustmentBrand(a, L);
    if (ownOnly(u, "adjustment") ? a.user_id !== u.id && a.pengaju_id !== u.id : u.brandIds !== "all" && !canSeeBrand(u, brand)) throw new HttpError(403, "Tidak punya akses");
    const asg = a.assignment_id ? await find("session_assignments", a.assignment_id) : undefined;
    const s = asg ? await find("live_sessions", asg.session_id) : undefined;
    const { teks, data } = parseAlasan(a.alasan);
    const pdf = new Pdf({ nomor: a.nomor });
    await pdf.kop("BERITA ACARA PENYESUAIAN", jenisLabel(a.jenis));
    const rows: [string, string][] = [
      ["Nomor catatan", a.nomor],
      ["Status", a.status.replace(/_/g, " ")],
      ["Nama", L.user.get(a.user_id)?.nama_lengkap ?? "-"],
      ["Brand", L.brandName(brand)],
      ["Sesi terkait", s ? `${L.platformName(s.platform_id)} · ${fmtDate(s.tanggal)} ${fmtRange(s.mulai_at, s.selesai_at)}` : "-"],
      ["Nilai jam", a.nilai_jam ? `${a.nilai_jam} jam` : "-"],
      ["Nilai rupiah", a.nilai_rupiah ? rp(a.nilai_rupiah) : "-"],
    ];
    if (data.tanggal) rows.push(["Tanggal", fmtDate(data.tanggal)]);
    if (data.perubahan) rows.push(["Perubahan tracker", Object.entries(data.perubahan).map(([k, v]) => `${k} = ${v}`).join(", ")]);
    if (data.rekening) rows.push(["Rekening baru", `${data.rekening.bank} · ${decrypt(data.rekening.no_rekening)} · a/n ${data.rekening.nama_rekening}`]);
    if (a.membatalkan_id) rows.push(["Membatalkan", (await find("adjustments", a.membatalkan_id, { includeDeleted: true }))?.nomor ?? a.membatalkan_id]);
    rows.push(["Bukti", a.bukti_url ? "Terlampir di sistem" : "-"]);
    pdf.info(rows);
    pdf.text("Alasan:", { bold: true });
    pdf.text(teks);
    pdf.doc.moveDown(1.5);
    pdf.signatures([
      { peran: "Diajukan Oleh", nama: L.user.get(a.pengaju_id)?.nama_lengkap ?? "", jabatan: "", waktu: a.created_at },
      {
        peran: a.status === "ditolak" ? "Ditolak Oleh" : "Disetujui Oleh",
        nama: a.approver_id ? L.user.get(a.approver_id)?.nama_lengkap ?? "" : "",
        jabatan: "",
        waktu: a.approved_at || undefined,
        keputusan: a.status === "ditolak" ? "tolak" : "setuju",
      },
    ]);
    pdf.text(`Dicetak ${fmtDateTime(new Date().toISOString())}`, { size: 7 });
    const buf = await pdf.finish({ jenis: "berita_acara_penyesuaian", sumber_tabel: "adjustments", sumber_id: a.id, actorId: u.id });
    return pdfResponse(buf, `berita-acara-${a.nomor}.pdf`);
  });
}
