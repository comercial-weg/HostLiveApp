"use client";

import Link from "next/link";

/**
 * Halaman galat di dalam aplikasi (menu tetap tampil). Menggantikan layar
 * "Application error" mentah bila sebuah halaman gagal dimuat.
 */
export default function AppSegmentError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
      <h1 className="text-lg font-semibold">Halaman belum bisa dimuat</h1>
      <p className="mt-2 text-slate-600">
        Biasanya karena Google Sheets sedang membatasi jumlah akses. Data Anda aman. Tunggu beberapa detik lalu tekan
        Coba lagi.
      </p>
      {error.digest && <p className="mt-2 text-xs text-slate-400">Kode untuk admin: {error.digest}</p>}
      <div className="mt-4 flex gap-2">
        <button onClick={reset} className="rounded-lg bg-primary px-4 py-2 font-medium text-on-primary">
          Coba lagi
        </button>
        <Link prefetch={false} href="/" className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700">
          Ke Beranda
        </Link>
      </div>
    </div>
  );
}
