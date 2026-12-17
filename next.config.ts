import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit membaca file font AFM dari node_modules; jangan dibundel.
  serverExternalPackages: ["pdfkit"],
  experimental: {
    // Foto absen dikirim sebagai data URL lewat server action.
    serverActions: { bodySizeLimit: "8mb" },
  },
};

export default nextConfig;
