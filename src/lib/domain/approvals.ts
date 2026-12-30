import "server-only";
import { all } from "../db";
import { SessionUser, can, canSeeBrand, hasRole } from "../rbac";
import { fmtDate } from "../time";
import { Lookups, sessionLabel } from "./common";
import { canDecide, jenisLabel, parseAlasan } from "./adjustment";
import { LEAVE_RULES } from "./schedule";

/**
 * Pusat approval (Brief UI/UX F7 & M9): satu daftar kartu untuk jadwal,
 * izin/libur, tukar shift, catatan manual, dan pembayaran. Setujui/Tolak ada
 * di kartu dan memakai fungsi domain yang sama dengan halaman asalnya, jadi
 * status, notifikasi, dan log audit tetap sama. Pembayaran (dokumen yang
 * ditandatangani) selalu membuka rincian dulu.
 */
export type ApprovalType = "jadwal" | "izin" | "tukar" | "catatan" | "pembayaran";

export type ApprovalCard = {
  key: string;
  type: ApprovalType;
  id: string;
  from: string;
  at: string;
  title: string;
  sub: string;
  detail?: string;
  href: string;
  /** false = tombol di kartu tidak ditampilkan (wajib buka rincian). */
  inline: boolean;
};

export const APPROVAL_LABEL: Record<ApprovalType, string> = {
  jadwal: "Jadwal", izin: "Izin & libur", tukar: "Tukar shift", catatan: "Catatan manual", pembayaran: "Pembayaran",
};

export async function loadApprovals(u: SessionUser, L: Lookups): Promise<ApprovalCard[]> {
  const [weeks, sessions, assignments, leaves, swaps, adjustments, approvals, requests] = await Promise.all([
    all("schedule_weeks"), all("live_sessions"), all("session_assignments"), all("leave_requests"), all("swap_requests"),
    all("adjustments"), all("payment_approvals"), all("payment_requests"),
  ]);
  const cards: ApprovalCard[] = [];
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const aMap = new Map(assignments.map((a) => [a.id, a]));
  const seesUser = (userId: string) => u.brandIds === "all" || L.brandsOf(userId).some((b) => canSeeBrand(u, b));
  const asgLabel = (id: string) => {
    const a = aMap.get(id);
    const s = a && sMap.get(a.session_id);
    return s ? sessionLabel(s, L) : "-";
  };

  if (hasRole(u, "super_admin", "brand_approval")) {
    for (const w of weeks.filter((x) => x.status === "menunggu_approval" && (hasRole(u, "super_admin") || canSeeBrand(u, x.brand_id)))) {
      const ss = sessions.filter((s) => s.week_id === w.id && s.status !== "batal");
      const kosong = ss.filter((s) => s.status === "kosong").length;
      cards.push({
        key: `w-${w.id}`, type: "jadwal", id: w.id, from: L.userName(w.created_by) || "Koordinator", at: w.updated_at,
        title: `Jadwal ${L.brandName(w.brand_id)} ${fmtDate(w.tgl_mulai_minggu)}`,
        sub: `${ss.length} slot${kosong ? ` · ${kosong} slot dikosongkan` : ""}`,
        href: `/jadwal?brand=${w.brand_id}&minggu=${w.tgl_mulai_minggu}`, inline: true,
      });
    }
  }
  if (can(u, "pengajuan", "S")) {
    for (const l of leaves.filter((x) => x.status === "diajukan" && x.user_id !== u.id && seesUser(x.user_id))) {
      cards.push({
        key: `l-${l.id}`, type: "izin", id: l.id, from: L.userName(l.user_id), at: l.created_at,
        title: `${LEAVE_RULES[l.jenis as keyof typeof LEAVE_RULES]?.label ?? l.jenis} · ${L.userName(l.user_id)}`,
        sub: l.assignment_id ? asgLabel(l.assignment_id) : `${fmtDate(l.tgl_mulai)}${l.tgl_selesai !== l.tgl_mulai ? ` – ${fmtDate(l.tgl_selesai)}` : ""}`,
        detail: l.alasan, href: l.bukti_url || "/pengajuan", inline: true,
      });
    }
    for (const sw of swaps.filter((x) => x.status === "diajukan" && x.disetujui_rekan_at && seesUser(x.to_user_id))) {
      const from = aMap.get(sw.from_assignment_id);
      cards.push({
        key: `s-${sw.id}`, type: "tukar", id: sw.id, from: L.userName(from?.user_id ?? ""), at: sw.disetujui_rekan_at,
        title: `Tukar shift · ${L.userName(from?.user_id ?? "")} → ${L.userName(sw.to_user_id)}`,
        sub: `${asgLabel(sw.from_assignment_id)}${sw.to_assignment_id ? ` ⇄ ${asgLabel(sw.to_assignment_id)}` : " (digantikan)"} · rekan sudah setuju`,
        href: "/pengajuan", inline: true,
      });
    }
  }
  for (const a of adjustments.filter((x) => x.status === "diajukan")) {
    if (!(await canDecide(u, a)).ok) continue;
    const { teks } = parseAlasan(a.alasan);
    cards.push({
      key: `a-${a.id}`, type: "catatan", id: a.id, from: L.userName(a.pengaju_id), at: a.created_at,
      title: `${jenisLabel(a.jenis)} · ${L.userName(a.user_id)}`,
      sub: [a.nomor, a.nilai_jam ? `${a.nilai_jam} jam` : "", a.nilai_rupiah ? `Rp ${a.nilai_rupiah.toLocaleString("id-ID")}` : "", a.assignment_id ? asgLabel(a.assignment_id) : ""].filter(Boolean).join(" · "),
      detail: teks, href: `/penyesuaian/${a.id}`, inline: true,
    });
  }
  const mine = approvals.filter((a) => a.user_id === u.id && !a.keputusan);
  for (const r of requests.filter((x) => x.status === "diajukan" && mine.some((a) => a.request_id === x.id))) {
    cards.push({
      key: `p-${r.id}`, type: "pembayaran", id: r.id, from: L.userName(r.created_by), at: r.diajukan_at || r.created_at,
      title: `Pembayaran ${r.nomor_dokumen || ""} · ${L.brandName(r.brand_id)}`,
      sub: `Rp ${(r.total ?? 0).toLocaleString("id-ID")}`, href: `/pembayaran/${r.id}`, inline: false,
    });
  }
  return cards.sort((a, b) => a.at.localeCompare(b.at));
}
