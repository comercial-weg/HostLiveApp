import { Feature, SessionUser, can, hasRole, isHostOrOp, isManagerial } from "./rbac";

export type NavItem = { href: string; label: string; icon: string; mobile?: boolean };

/** Bisa membuka Pusat approval (jadwal, izin/tukar, catatan manual, pembayaran). */
export function canApprove(u: SessionUser) {
  return hasRole(u, "super_admin", "manager", "koordinator", "brand_approval", "finance", "hr", "signatory");
}

/** Menu HR: HR, Koordinator live (sementara memegang tugas HR), Manager, Super Admin. */
export function canHr(u: SessionUser) {
  return hasRole(u, "super_admin", "manager", "koordinator", "hr");
}

/** Host/OP murni (tanpa peran pengelola): beranda = Hari Saya. */
export function isWorkerOnly(u: SessionUser) {
  return isHostOrOp(u) && !isManagerial(u) && !hasRole(u, "signatory");
}

export type MenuProfile = "host" | "op" | "koordinator" | "penyetuju" | "finance" | "hr" | "super_admin";

/** Peran utama untuk menu (Brief UI/UX bagian 4). Akun multi-peran memakai peran tertinggi. */
export function menuProfile(u: SessionUser): MenuProfile {
  if (hasRole(u, "super_admin")) return "super_admin";
  if (hasRole(u, "koordinator")) return "koordinator";
  if (hasRole(u, "manager", "signatory", "brand_approval")) return "penyetuju";
  if (hasRole(u, "finance")) return "finance";
  if (hasRole(u, "hr")) return "hr";
  if (hasRole(u, "host_inhouse", "host_freelance")) return "host";
  return "op";
}

/** Penanda tombol "Lainnya" di bar bawah (membuka menu lengkap). */
export const MORE_HREF = "#lainnya";

/**
 * Bar bawah HP, maksimal 5 menu sesuai peran (Brief UI/UX bagian 4).
 * Menu yang tidak boleh dibuka akun ini tidak ditampilkan; server tetap
 * memeriksa izin di setiap halaman.
 */
export function bottomNavFor(u: SessionUser, groups: { items: NavItem[] }[]): NavItem[] {
  const allowed = new Set(groups.flatMap((g) => g.items.map((i) => i.href)));
  const I = {
    beranda: { href: "/", label: "Beranda", icon: "beranda" },
    hariSaya: { href: "/", label: "Hari Saya", icon: "harisaya" },
    jadwalSaya: { href: "/saya/jadwal", label: "Jadwal", icon: "jadwal" },
    jadwal: { href: "/jadwal", label: "Jadwal", icon: "jadwal" },
    pengajuan: { href: "/pengajuan", label: "Pengajuan", icon: "pengajuan" },
    fee: { href: "/saya/fee", label: "Fee", icon: "fee" },
    profil: { href: "/saya/profil", label: "Profil", icon: "profil" },
    laporan: { href: "/sesi", label: "Laporan", icon: "laporan" },
    verifikasi: { href: "/tracker", label: "Verifikasi", icon: "verifikasi" },
    approval: { href: "/approval", label: "Approval", icon: "approval" },
    performa: { href: "/dashboard", label: "Performa", icon: "dashboard" },
    dashboard: { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
    pembayaran: { href: "/pembayaran", label: "Pembayaran", icon: "pembayaran" },
    notifikasi: { href: "/notifikasi", label: "Notifikasi", icon: "notifikasi" },
    absensi: { href: "/absensi", label: "Absensi", icon: "absensi" },
    lainnya: { href: MORE_HREF, label: "Lainnya", icon: "lainnya" },
  } satisfies Record<string, NavItem>;
  const plan: Record<MenuProfile, NavItem[]> = {
    host: [I.hariSaya, I.jadwalSaya, I.pengajuan, I.fee, I.profil],
    op: [I.hariSaya, I.jadwalSaya, I.laporan, I.pengajuan, I.profil],
    koordinator: [I.beranda, I.jadwal, I.verifikasi, I.approval, I.lainnya],
    penyetuju: [I.beranda, I.approval, I.jadwal, I.performa, I.lainnya],
    finance: [I.beranda, I.pembayaran, I.approval, I.notifikasi, I.lainnya],
    hr: [I.beranda, I.absensi, I.pengajuan, I.notifikasi, I.lainnya],
    super_admin: [I.beranda, I.jadwal, I.approval, I.dashboard, I.lainnya],
  };
  return plan[menuProfile(u)].filter((i) => i.href === "/" || i.href === MORE_HREF || allowed.has(i.href));
}

export function navFor(u: SessionUser, unread = 0): { group: string; items: NavItem[] }[] {
  const f = (feature: Feature, level = "L") => can(u, feature, level);
  const worker = isHostOrOp(u);
  const mgr = hasRole(u, "super_admin", "manager", "koordinator", "brand_approval");
  const hr = canHr(u);
  // Sidebar dikelompokkan per fungsi (Dokumen Revisi poin 8). `icon` adalah
  // nama ikon di src/components/nav-links.tsx (satu ikon per fungsi).
  const groups: { group: string; items: (NavItem | false)[] }[] = [
    {
      group: "Utama",
      items: [
        { href: "/", label: isWorkerOnly(u) ? "Hari Saya" : "Beranda", icon: isWorkerOnly(u) ? "harisaya" : "beranda", mobile: true },
        { href: "/notifikasi", label: unread ? `Notifikasi (${unread})` : "Notifikasi", icon: "notifikasi", mobile: !worker },
      ],
    },
    {
      group: "Jadwal",
      items: [
        worker && { href: "/saya/jadwal", label: "Jadwal Saya", icon: "jadwal", mobile: true },
        mgr && f("jadwal") && { href: "/jadwal", label: "Susun & Approval Jadwal", icon: "susun" },
        worker && { href: "/ketersediaan", label: "Ketersediaan", icon: "ketersediaan" },
        worker && !mgr && f("pengajuan") && { href: "/pengajuan", label: "Izin, Libur, Tukar", icon: "pengajuan" },
      ],
    },
    {
      group: "Sesi & Laporan",
      items: [
        worker && { href: "/sesi", label: "Sesi & Absen", icon: "sesi", mobile: true },
        hasRole(u, "super_admin", "manager", "koordinator", "brand_approval", "finance", "hr") && f("absensi") && { href: "/absensi", label: "Absensi", icon: "absensi" },
        hasRole(u, "super_admin", "manager", "koordinator", "brand_approval") && { href: "/tracker", label: "Tracker & Verifikasi", icon: "tracker" },
        hasRole(u, "super_admin", "manager", "koordinator") && { href: "/dashboard/data", label: "Status Data & Kunci", icon: "kunci" },
        f("dashboard") && { href: "/dashboard", label: worker && !mgr ? "Performa Saya" : "Dashboard", icon: "dashboard", mobile: !worker },
        f("leaderboard") && { href: "/leaderboard", label: "Leaderboard", icon: "leaderboard" },
        hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr") && { href: "/roas", label: "ROAS Live", icon: "roas" },
      ],
    },
    {
      group: "Approval",
      items: [
        canApprove(u) && { href: "/approval", label: "Pusat Approval", icon: "approval" },
        mgr && f("pengajuan") && { href: "/pengajuan", label: "Pengajuan Izin & Tukar", icon: "pengajuan" },
      ],
    },
    {
      // Spesifikasi F1 / FN1–FN7: menu Finance (sementara tugasnya dipegang Koordinator live).
      group: "Finance",
      items: [
        hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr", "signatory", "brand_approval") && { href: "/pembayaran", label: "Rekap & Pengajuan Bayar", icon: "pembayaran" },
        f("adjustment") && !worker && { href: "/finance/transport", label: "Transport & Makan", icon: "transport" },
        f("adjustment") && { href: "/penyesuaian", label: "Penyesuaian (Catatan Manual)", icon: "catatan" },
        hasRole(u, "super_admin", "manager", "koordinator", "finance") && { href: "/finance/slip", label: "Slip & Unduhan", icon: "slip" },
        hasRole(u, "host_freelance", "op_freelance", "host_inhouse", "op_inhouse") && { href: "/saya/fee", label: "Fee Saya", icon: "fee", mobile: true },
      ],
    },
    {
      // Spesifikasi F1 / HR1–HR5: menu HR.
      group: "HR",
      items: [
        hr && { href: "/hr/host", label: "Data Host", icon: "host" },
        hr && { href: "/hr/kontrak", label: "Kontrak", icon: "kontrak" },
        hr && { href: "/hr/tier", label: "Tier & Tarif", icon: "tier" },
        hr && { href: "/hr/kehadiran", label: "Kehadiran & Izin", icon: "kehadiran" },
        hr && { href: "/hr/riwayat", label: "Riwayat Perubahan", icon: "riwayat" },
        hasRole(u, "super_admin", "finance", "hr", "koordinator") && { href: "/hr/gaji", label: "Gaji Karyawan", icon: "gaji" },
      ],
    },
    {
      group: "Pengaturan",
      items: [
        f("master") && { href: "/master", label: "Data Master", icon: "master" },
        !f("master") && hasRole(u, "brand_approval") && { href: "/master/products", label: "Produk", icon: "produk" },
        f("audit") && { href: "/audit", label: "Log Audit", icon: "audit" },
        { href: "/saya/profil", label: "Profil & Tampilan", icon: "profil" },
      ],
    },
  ];
  return groups
    .map((g) => ({ group: g.group, items: g.items.filter(Boolean) as NavItem[] }))
    .filter((g) => g.items.length);
}
