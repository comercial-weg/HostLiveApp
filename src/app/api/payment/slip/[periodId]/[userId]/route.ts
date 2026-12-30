import { decrypt } from "@/lib/crypto";
import { all, find } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { Pdf, nextDocNumber, pdfResponse, rp, terbilang } from "@/lib/pdf";
import { fmtDate, fmtRange, todayWib } from "@/lib/time";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { JENIS_JAM_LABEL, cleanKeterangan, isBrandApprovalOnly, isHostFeeItem, itemMeta, latestRequests, loadCtx } from "@/lib/domain/payment";
import type { Item } from "@/lib/domain/payment";
import { HttpError, handle } from "../../../_lib";

/** Slip fee per orang per periode. Pemilik slip setelah dibayar; pengelola sesuai brand. */
export function GET(_req: Request, ctx: { params: Promise<{ periodId: string; userId: string }> }) {
  return handle(async () => {
    const { periodId, userId } = await ctx.params;
    const u = await currentUser();
    if (!u) throw new HttpError(401, "Silakan login");
    const p = await find("payment_periods", periodId);
    if (!p) throw new HttpError(404, "Periode tidak ditemukan");
    const [items, requests, proofs, docs, c] = await Promise.all([all("payment_items"), all("payment_requests"), all("payment_proofs"), all("generated_documents"), loadCtx()]);
    let its = (items as Item[]).filter((i) => i.period_id === p.id && i.user_id === userId && !i.batal);
    if (u.id !== userId) {
      // Pengelola: OP tanpa peran pengelola tidak pernah sampai sini (bukan PAYMENT_ROLES).
      if (!hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr", "brand_approval")) throw new HttpError(403, "Tidak punya akses");
      if (u.brandIds !== "all") its = its.filter((i) => canSeeBrand(u, itemMeta(i, c, p).brand_id));
      // Brand Approval hanya fee host freelance, bukan slip OP atau lembur in-house.
      if (isBrandApprovalOnly(u)) its = its.filter((i) => isHostFeeItem(i, c, p));
    }
    if (!its.length) throw new HttpError(404, "Tidak ada item pembayaran untuk orang ini di periode ini");
    // Spesifikasi FN7 + status "Dibayar": slip muncul di akun host setelah pembayarannya dicatat.
    // Pengelola (Koordinator/Finance/dst.) tetap bisa melihat slip sebelum dibayar untuk pengecekan.
    const manager = hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr", "brand_approval");
    if (u.id === userId && !manager) {
      const paidReq = new Set(requests.filter((r) => r.status === "dibayar").map((r) => r.id));
      its = its.filter((i) => i.request_id && paidReq.has(i.request_id));
      if (!its.length) throw new HttpError(404, "Slip tersedia setelah pembayaran periode ini dicatat Finance");
    }
    const key = `${p.id}:${userId}`;
    const nomor = docs.find((d) => d.jenis === "slip" && d.sumber_id === key)?.nomor ?? (await nextDocNumber("SLIP", todayWib()));
    const reqIds = new Set(its.map((i) => i.request_id).filter(Boolean));
    const reqs = latestRequests(requests, p.id).filter((r) => reqIds.has(r.id));
    const paid = proofs.filter((x) => reqIds.has(x.request_id)).map((x) => x.tanggal_bayar).sort().pop();
    const usr = c.L.user.get(userId);
    const prof = c.L.profile.get(userId);
    const total = its.reduce((a, i) => a + (i.nominal ?? 0), 0);

    const pdf = new Pdf({ nomor });
    await pdf.kop("SLIP FEE", `Periode ${fmtDate(p.tgl_mulai)} – ${fmtDate(p.tgl_selesai)}`);
    pdf.info([
      ["Nama", usr?.nama_lengkap ?? "-"],
      ["Rekening", prof ? `${prof.bank} · ${decrypt(prof.no_rekening)} · a/n ${prof.nama_rekening}` : "-"],
      ["Status", reqs.length ? reqs.map((r) => `${r.nomor_dokumen} (${r.status.replace(/_/g, " ")})`).join(", ") : p.status],
      ["Tanggal bayar", paid ? fmtDate(paid, true) : "Belum dibayar"],
    ]);
    const rows = its
      .map((i) => {
        const meta = itemMeta(i, c, p);
        const asg = i.assignment_id ? c.assignment.get(i.assignment_id) : undefined;
        const s = asg ? c.session.get(asg.session_id) : undefined;
        return {
          sort: meta.tanggal + (s?.mulai_at ?? ""),
          tanggal: fmtDate(meta.tanggal),
          ket: s ? `${c.L.brandName(s.brand_id)} · ${c.L.platformName(s.platform_id)} · ${fmtRange(s.mulai_at, s.selesai_at)}` : `${c.L.brandName(meta.brand_id)} · ${cleanKeterangan(i.keterangan)}`,
          jenis: JENIS_JAM_LABEL[i.jenis_jam] ?? i.jenis_jam,
          jam: i.jenis_jam === "transport" ? `${i.jam_atau_hari} hari` : i.jam_atau_hari ? `${i.jam_atau_hari} jam` : "-",
          tarif: i.tarif ? rp(i.tarif) : "-",
          nominal: rp(i.nominal ?? 0),
        };
      })
      .sort((a, b) => a.sort.localeCompare(b.sort));
    pdf.table(
      [
        { key: "tanggal", label: "Tanggal", width: 10 },
        { key: "ket", label: "Sesi / keterangan", width: 30 },
        { key: "jenis", label: "Jenis", width: 11 },
        { key: "jam", label: "Durasi", width: 8, align: "right" },
        { key: "tarif", label: "Tarif", width: 10, align: "right" },
        { key: "nominal", label: "Nominal", width: 11, align: "right" },
      ],
      rows,
      { totalRow: { tanggal: "", ket: "Total", jenis: "", jam: "", tarif: "", nominal: rp(total) } },
    );
    pdf.text(`Terbilang: ${terbilang(total)}`);
    const buf = await pdf.finish({ jenis: "slip", sumber_tabel: "payment_periods", sumber_id: key, actorId: u.id });
    return pdfResponse(buf, `slip-${usr?.nama_panggilan ?? userId}-${p.tgl_mulai}.pdf`);
  });
}
