import { Feature, SessionUser, can, hasRole, isHostOrOp } from "./rbac";

export type NavItem = { href: string; label: string; icon: string; mobile?: boolean };

export function navFor(u: SessionUser, unread = 0): { group: string; items: NavItem[] }[] {
  const f = (feature: Feature, level = "L") => can(u, feature, level);
  const worker = isHostOrOp(u);
  const mgr = hasRole(u, "super_admin", "manager", "koordinator", "brand_approval");
  // Sidebar dikelompokkan per fungsi (Dokumen Revisi poin 8). `icon` adalah
  // nama ikon di src/components/nav-links.tsx (satu ikon per fungsi).
  const groups: { group: string; items: (NavItem | false)[] }[] = [
    {
      group: "Utama",
      items: [
        { href: "/", label: "Beranda", icon: "beranda", mobile: true },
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
        f("dashboard") && { href: "/dashboard", label: worker && !mgr ? "Performa Saya" : "Dashboard", icon: "dashboard", mobile: !worker },
        f("leaderboard") && { href: "/leaderboard", label: "Leaderboard", icon: "leaderboard" },
      ],
    },
    {
      group: "Approval",
      items: [
        mgr && f("pengajuan") && { href: "/pengajuan", label: "Pengajuan Izin & Tukar", icon: "pengajuan" },
        f("adjustment") && { href: "/penyesuaian", label: "Catatan Manual", icon: "catatan" },
      ],
    },
    {
      group: "Fee & Pembayaran",
      items: [
        hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr", "signatory", "brand_approval") && { href: "/pembayaran", label: "Pembayaran", icon: "pembayaran" },
        hasRole(u, "host_freelance", "op_freelance", "host_inhouse", "op_inhouse") && { href: "/saya/fee", label: hasRole(u, "host_freelance") ? "Fee Saya" : "Pembayaran Saya", icon: "fee", mobile: true },
      ],
    },
    {
      group: "Pengaturan",
      items: [
        f("master") && { href: "/master", label: "Data Master", icon: "master" },
        !f("master") && hasRole(u, "brand_approval") && { href: "/master/products", label: "Produk", icon: "produk" },
        f("audit") && { href: "/audit", label: "Log Audit", icon: "audit" },
      ],
    },
  ];
  return groups
    .map((g) => ({ group: g.group, items: g.items.filter(Boolean) as NavItem[] }))
    .filter((g) => g.items.length);
}
