import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { THEME_COOKIE, normalizeTheme } from "@/lib/theme";

export const metadata: Metadata = {
  title: "Host Live",
  description: "Sistem Host Live Terintegrasi",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Host Live", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#4f46e5",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Tema dari cookie supaya warna benar sejak halaman pertama tampil (tanpa kedipan warna lama).
  const tema = normalizeTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="id" data-theme={tema}>
      <body className="text-slate-900 antialiased">{children}</body>
    </html>
  );
}
