import "server-only";
import { all } from "../db";
import { SessionUser, can, canSeeBrand, hasRole } from "../rbac";
import { getSettings } from "../settings";
import { addDays, fmtTime, todayWib } from "../time";
import { Lookups, scopeByBrand } from "./common";
import { perluKeputusan, slotKelas } from "./slot";
import { minutesUntil, sessionPhase } from "./session-status";

/**
 * Daftar "Perlu tindakan" (Brief UI/UX bagian 8 & 10): satu baris per hal
 * yang menunggu, diurutkan menurut tenggat. Baris bernilai nol tidak dibuat.
 * Setiap baris punya satu tombol yang membuka layar penyelesaiannya.
 */
export type QueueKind = "belum_absen" | "slot_kosong" | "laporan" | "tukar" | "izin" | "jadwal_approval" | "jadwal_draf" | "catatan" | "pembayaran";

export type QueueItem = {
  key: string;
  kind: QueueKind;
  title: string;
  sub: string;
  /** ISO; dipakai untuk urutan (paling mendesak dulu). */
  deadline: string;
  href: string;
  action: string;
  /** true = bisa diputuskan langsung dari Pusat approval. */
  approval?: boolean;
};

const plural = (n: number, s: string) => `${n} ${s}`;

export async function loadQueue(u: SessionUser, L: Lookups, now = new Date()): Promise<QueueItem[]> {
  const [sessions, assignments, logs, reports, weeks, leaves, swaps, adjustments, approvals, requests, settings] = await Promise.all([
    all("live_sessions"),
    all("session_assignments"),
    all("attendance_logs"),
    all("live_reports"),
    all("schedule_weeks"),
    all("leave_requests"),
    all("swap_requests"),
    all("adjustments"),
    all("payment_approvals"),
    all("payment_requests"),
    getSettings(),
  ]);
  const items: QueueItem[] = [];
  const today = todayWib();
  const nowIso = now.toISOString();
  const bukaMenit = Number(settings.checkin_buka_menit) || 30;
  const koord = hasRole(u, "super_admin", "koordinator");
  const scoped = scopeByBrand(u, sessions).filter((s) => s.status !== "batal");
  const active = assignments.filter((a) => !["batal", "diganti"].includes(a.status));
  const activeBySession = new Map<string, typeof active>();
  for (const a of active) activeBySession.set(a.session_id, [...(activeBySession.get(a.session_id) ?? []), a]);
  const logsByAsg = new Map<string, typeof logs>();
  for (const l of logs) if (l.aktif && !l.deleted_at) logsByAsg.set(l.assignment_id, [...(logsByAsg.get(l.assignment_id) ?? []), l]);

  // 1. Belum absen: mulai 10 menit sebelum sesi sampai absen masuk (Koordinator).
  if (koord || hasRole(u, "manager")) {
    for (const s of scoped.filter((x) => x.tanggal === today || x.tanggal === addDays(today, -1))) {
      for (const a of activeBySession.get(s.id) ?? []) {
        if (sessionPhase({ session: s, logs: logsByAsg.get(a.id) ?? [], now, bukaMenit }) !== "belum_hadir") continue;
        const m = minutesUntil(s.mulai_at, now);
        const wa = (L.user.get(a.user_id)?.no_wa ?? "").replace(/\D/g, "");
        items.push({
          key: `absen-${a.id}`,
          kind: "belum_absen",
          title: `Belum absen: ${L.userName(a.user_id)}`,
          sub: `${fmtTime(s.mulai_at)} ${L.brandName(s.brand_id)} · ${a.peran.toUpperCase()} · ${m > 0 ? `${m} mnt lagi` : `terlambat ${-m} mnt`}`,
          deadline: s.mulai_at,
          href: wa ? `https://wa.me/${wa}` : `/jadwal/sesi/${s.id}`,
          action: wa ? "Hubungi" : "Buka",
        });
      }
    }
  }

  // 2. Slot hari ini (yang belum lewat) tanpa keputusan host.
  if (koord || hasRole(u, "manager", "brand_approval")) {
    const kosong = scoped
      .filter((s) => s.tanggal === today && s.selesai_at > nowIso)
      .filter((s) => {
        const v = activeBySession.get(s.id) ?? [];
        return perluKeputusan(slotKelas(s, v.filter((a) => a.peran !== "op").length, v.filter((a) => a.peran === "op").length));
      })
      .sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
    if (kosong.length) {
      items.push({
        key: "slot-kosong",
        kind: "slot_kosong",
        title: kosong.length === 1 ? `Slot ${fmtTime(kosong[0].mulai_at)} tanpa host` : `${kosong.length} slot hari ini tanpa host`,
        sub: kosong.slice(0, 3).map((s) => `${fmtTime(s.mulai_at)} ${L.platformName(s.platform_id)}`).join(", ") + (kosong.length > 3 ? ", …" : ""),
        deadline: kosong[0].mulai_at,
        href: kosong.length === 1 ? `/jadwal/sesi/${kosong[0].id}` : "/jadwal",
        action: "Isi slot",
      });
    }
  }

  // 3. Laporan menunggu verifikasi.
  if (can(u, "tracker", "V") || hasRole(u, "super_admin", "koordinator", "brand_approval")) {
    const ids = new Set(scoped.map((s) => s.id));
    const waiting = reports.filter((r) => r.status === "diajukan" && ids.has(r.session_id)).sort((a, b) => (a.updated_at || a.created_at).localeCompare(b.updated_at || b.created_at));
    if (waiting.length) {
      const oldest = waiting[0].updated_at || waiting[0].created_at;
      items.push({
        key: "laporan",
        kind: "laporan",
        title: `${plural(waiting.length, "laporan")} menunggu verifikasi`,
        sub: `Tertua ${ageText(oldest, now)}`,
        deadline: new Date(new Date(oldest).getTime() + 24 * 3_600_000).toISOString(),
        href: "/tracker",
        action: "Periksa",
      });
    }
  }

  // 4. Tukar shift dan izin menunggu keputusan.
  if (can(u, "pengajuan", "S")) {
    const sw = swaps.filter((s) => s.status === "diajukan" && s.disetujui_rekan_at);
    if (sw.length) {
      const first = sw
        .map((s) => assignments.find((a) => a.id === s.from_assignment_id))
        .map((a) => sessions.find((s) => s.id === a?.session_id)?.mulai_at ?? nowIso)
        .sort()[0];
      items.push({ key: "tukar", kind: "tukar", title: `${plural(sw.length, "tukar shift")}`, sub: `Batas keputusan ${dayText(first, now)}`, deadline: first, href: "/pengajuan", action: "Putuskan", approval: true });
    }
    const lv = leaves.filter((l) => l.status === "diajukan" && l.user_id !== u.id);
    if (lv.length) {
      const first = lv.map((l) => `${l.tgl_mulai}T00:00:00+07:00`).sort()[0];
      items.push({ key: "izin", kind: "izin", title: `${plural(lv.length, "pengajuan izin/libur")}`, sub: `Mulai paling awal ${dayText(new Date(first).toISOString(), now)}`, deadline: new Date(first).toISOString(), href: "/pengajuan", action: "Putuskan", approval: true });
    }
  }

  // 5. Jadwal menunggu approval brand / draf yang perlu disusun.
  const myWeeks = weeks.filter((w) => canSeeBrand(u, w.brand_id));
  if (hasRole(u, "super_admin", "manager", "brand_approval")) {
    for (const w of myWeeks.filter((x) => x.status === "menunggu_approval")) {
      const n = sessions.filter((s) => s.week_id === w.id && s.status !== "batal").length;
      items.push({ key: `week-${w.id}`, kind: "jadwal_approval", title: `Jadwal ${L.brandName(w.brand_id)} ${shortRange(w.tgl_mulai_minggu)}`, sub: `${n} slot menunggu persetujuan`, deadline: `${w.tgl_mulai_minggu}T00:00:00+07:00`, href: `/jadwal?brand=${w.brand_id}&minggu=${w.tgl_mulai_minggu}`, action: "Tinjau", approval: true });
    }
  }
  if (koord) {
    const draf = myWeeks.filter((w) => (w.status === "draf" || w.status === "revisi") && w.tgl_mulai_minggu >= addDays(today, -6));
    if (draf.length) {
      const first = draf.map((w) => w.tgl_mulai_minggu).sort()[0];
      items.push({ key: "draf", kind: "jadwal_draf", title: `${plural(draf.length, "draf jadwal")} belum diajukan`, sub: draf.map((w) => `${L.brandName(w.brand_id)} ${shortRange(w.tgl_mulai_minggu)}`).join(", "), deadline: `${first}T00:00:00+07:00`, href: "/jadwal", action: "Susun" });
    }
  }

  // 6. Catatan manual menunggu (bukan milik sendiri).
  if (can(u, "adjustment", "S") || hasRole(u, "super_admin", "koordinator", "manager")) {
    const adj = adjustments.filter((a) => a.status === "diajukan" && a.pengaju_id !== u.id);
    if (adj.length) {
      const oldest = adj.map((a) => a.created_at).sort()[0];
      items.push({ key: "catatan", kind: "catatan", title: `${plural(adj.length, "catatan manual")} menunggu`, sub: `Tertua ${ageText(oldest, now)}`, deadline: new Date(new Date(oldest).getTime() + 48 * 3_600_000).toISOString(), href: "/penyesuaian", action: "Tinjau", approval: true });
    }
  }

  // 7. Pembayaran menunggu tanda tangan/approval saya.
  const mine = approvals.filter((a) => a.user_id === u.id && !a.keputusan && requests.some((r) => r.id === a.request_id && r.status === "diajukan"));
  if (mine.length) {
    const reqs = requests.filter((r) => mine.some((a) => a.request_id === r.id));
    const oldest = reqs.map((r) => r.diajukan_at || r.created_at).sort()[0];
    items.push({ key: "bayar", kind: "pembayaran", title: `${plural(mine.length, "pengajuan pembayaran")} menunggu Anda`, sub: reqs.slice(0, 2).map((r) => r.nomor_dokumen).filter(Boolean).join(", ") || `Diajukan ${ageText(oldest, now)}`, deadline: new Date(new Date(oldest).getTime() + 48 * 3_600_000).toISOString(), href: "/pembayaran", action: "Tinjau", approval: true });
  }

  return items.sort((a, b) => a.deadline.localeCompare(b.deadline));
}

function ageText(iso: string, now: Date) {
  const m = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return `${m} menit`;
  if (m < 24 * 60) return `${Math.round(m / 60)} jam`;
  return `${Math.round(m / 1440)} hari`;
}

function dayText(iso: string, now: Date) {
  const d = new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const t = now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  if (d === t) return "hari ini";
  if (d === addDays(t, 1)) return "besok";
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });
}

function shortRange(monday: string) {
  const f = (d: string) => new Date(`${d}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });
  return `${f(monday)}–${f(addDays(monday, 6))}`;
}
