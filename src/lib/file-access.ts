import "server-only";
import { all } from "./db";
import { SessionUser, canSeeBrand, isManagerial, isOpOnly } from "./rbac";

/**
 * Hak membuka file (foto absen, screenshot, bukti, bukti transfer).
 * Peran pengelola boleh membuka semua file operasional. Host/OP hanya file
 * yang terkait data miliknya sendiri atau sesi tempat ia bertugas.
 */
export async function canAccessFile(u: SessionUser, url: string): Promise<boolean> {
  if (isManagerial(u) && u.brandIds === "all") return true;
  // Foto profil host/OP (revisi #14) boleh dilihat semua pengguna yang login: dipakai di jadwal dan detail orang.
  if ((await all("worker_profiles")).some((p) => p.foto_profil === url)) return true;
  // Pengelola per brand (Brand Approval): hanya file milik data di brand-nya.
  // Bukti transfer & form bertanda tangan memuat fee OP, jadi tidak termasuk (kecuali sebagai penandatangan/penerima).
  if (isManagerial(u) && (await brandScopedAccess(u, url))) return true;
  // Penandatangan (tanpa peran pengelola) boleh membuka form bertanda tangan basah pengajuan yang mencantumkan dirinya.
  const [requests, approvals] = await Promise.all([all("payment_requests"), all("payment_approvals")]);
  const wetReq = requests.filter((r) => r.berkas_ttd === url).map((r) => r.id);
  if (wetReq.length && approvals.some((a) => a.user_id === u.id && wetReq.includes(a.request_id))) return true;
  const [assignments, logs, evidence, reports, leaves, adjustments, proofs, items] = await Promise.all([
    all("session_assignments"),
    all("attendance_logs"),
    all("report_evidence"),
    all("live_reports"),
    all("leave_requests"),
    all("adjustments"),
    all("payment_proofs"),
    all("payment_items"),
  ]);
  const myAssign = new Set(assignments.filter((a) => a.user_id === u.id).map((a) => a.id));
  const mySessions = new Set(assignments.filter((a) => a.user_id === u.id).map((a) => a.session_id));
  if (logs.some((l) => (l.foto_url === url || l.bukti_manual_url === url) && myAssign.has(l.assignment_id))) return true;
  if (evidence.some((e) => e.file_url === url && mySessions.has(reports.find((r) => r.id === e.report_id)?.session_id ?? ""))) return true;
  if (leaves.some((l) => l.bukti_url === url && l.user_id === u.id)) return true;
  if (adjustments.some((a) => a.bukti_url === url && (a.user_id === u.id || a.pengaju_id === u.id))) return true;
  const myRequests = new Set(items.filter((i) => i.user_id === u.id && !i.batal).map((i) => i.request_id));
  // Bukti transfer gabungan (tanpa user_id) memuat nominal semua orang di pengajuan; OP tidak boleh melihatnya.
  if (proofs.some((p) => p.file_url === url && (p.user_id === u.id || (!p.user_id && !isOpOnly(u) && myRequests.has(p.request_id))))) return true;
  return false;
}

async function brandScopedAccess(u: SessionUser, url: string): Promise<boolean> {
  const [assignments, sessions, logs, evidence, reports, leaves, adjustments, access] = await Promise.all([
    all("session_assignments"),
    all("live_sessions"),
    all("attendance_logs"),
    all("report_evidence"),
    all("live_reports"),
    all("leave_requests"),
    all("adjustments"),
    all("user_brand_access"),
  ]);
  const sessionBrand = (sid: string | undefined) => sessions.find((s) => s.id === sid)?.brand_id ?? "";
  const asgBrand = (aid: string) => sessionBrand(assignments.find((a) => a.id === aid)?.session_id);
  const userBrands = (uid: string) => access.filter((a) => a.user_id === uid).map((a) => a.brand_id);
  const brands: string[] = [];
  for (const l of logs) if (l.foto_url === url || l.bukti_manual_url === url) brands.push(asgBrand(l.assignment_id));
  for (const e of evidence) if (e.file_url === url) brands.push(sessionBrand(reports.find((r) => r.id === e.report_id)?.session_id));
  for (const l of leaves) if (l.bukti_url === url) brands.push(...userBrands(l.user_id));
  for (const a of adjustments) if (a.bukti_url === url) brands.push(a.assignment_id ? asgBrand(a.assignment_id) : "", ...userBrands(a.user_id));
  return brands.some((b) => b && canSeeBrand(u, b));
}
