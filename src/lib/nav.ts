import { Feature, SessionUser, can, hasRole, isHostOrOp } from "./rbac";

export type NavItem = { href: string; label: string; icon: string; mobile?: boolean };

export function navFor(u: SessionUser, unread = 0): { group: string; items: NavItem[] }[] {
  const f = (feature: Feature, level = "L") => can(u, feature, level);
  const worker = isHostOrOp(u);
  const mgr = hasRole(u, "super_admin", "manager", "koordinator", "brand_approval");
  const groups: { group: string; items: (NavItem | false)[] }[] = [
    {
      group: "Utama",
      items: [
        { href: "/", label: "Beranda", icon: "🏠", mobile: true },
        worker && { href: "/sesi", label: "Sesi & Absen", icon: "📸", mobile: true },
        worker && { href: "/saya/jadwal", label: "Jadwal Saya", icon: "🗓️", mobile: true },
        { href: "/notifikasi", label: unread ? `Notifikasi (${unread})` : "Notifikasi", icon: "🔔", mobile: !worker },
      ],
    },
    {
      group: "Jadwal",
      items: [
        mgr && f("jadwal") && { href: "/jadwal", label: "Susun & Approval Jadwal", icon: "🧩" },
        f("pengajuan") && { href: "/pengajuan", label: worker && !mgr ? "Izin, Libur, Tukar" : "Pengajuan Izin & Tukar", icon: "📝" },
        worker && { href: "/ketersediaan", label: "Ketersediaan", icon: "✅" },
      ],
    },
    {
      group: "Operasional Live",
      items: [
        hasRole(u, "super_admin", "manager", "koordinator", "brand_approval", "finance", "hr") && f("absensi") && { href: "/absensi", label: "Absensi", icon: "🕒" },
        hasRole(u, "super_admin", "manager", "koordinator", "brand_approval") && { href: "/tracker", label: "Tracker & Verifikasi", icon: "📊" },
      ],
    },
    {
      group: "Analisa",
      items: [
        f("dashboard") && { href: "/dashboard", label: worker && !mgr ? "Performa Saya" : "Dashboard", icon: "📈", mobile: !worker },
        f("leaderboard") && { href: "/leaderboard", label: "Leaderboard", icon: "🏆" },
      ],
    },
    {
      group: "Pembayaran",
      items: [
        hasRole(u, "super_admin", "manager", "koordinator", "finance", "hr", "signatory", "brand_approval") && { href: "/pembayaran", label: "Pembayaran", icon: "💰" },
        hasRole(u, "host_freelance", "op_freelance", "host_inhouse", "op_inhouse") && { href: "/saya/fee", label: hasRole(u, "host_freelance") ? "Fee Saya" : "Pembayaran Saya", icon: "💵", mobile: true },
        f("adjustment") && { href: "/penyesuaian", label: "Catatan Manual", icon: "🧾" },
      ],
    },
    {
      group: "Admin",
      items: [
        f("master") && { href: "/master", label: "Data Master", icon: "🗂️" },
        !f("master") && hasRole(u, "brand_approval") && { href: "/master/products", label: "Produk", icon: "📦" },
        f("audit") && { href: "/audit", label: "Log Audit", icon: "🔍" },
      ],
    },
  ];
  return groups
    .map((g) => ({ group: g.group, items: g.items.filter(Boolean) as NavItem[] }))
    .filter((g) => g.items.length);
}
