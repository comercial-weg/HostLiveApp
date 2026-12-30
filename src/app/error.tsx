"use client";

/** Ditampilkan bila halaman gagal dimuat, misalnya Google Sheets sedang kena batas kuota. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Di produksi Next menyembunyikan pesan galat server, jadi pesannya dibuat umum.
  return (
    <div className="mx-4 mt-16 max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-sm shadow-sm sm:mx-auto">
      <h1 className="text-lg font-semibold">Halaman belum bisa dimuat</h1>
      <p className="mt-2 text-slate-600">
        Kemungkinan besar Google Sheets sedang membatasi jumlah permintaan. Data Anda aman; tunggu beberapa detik lalu tekan
        Coba lagi. Jika terus terjadi, hubungi admin{error.digest ? ` (kode ${error.digest})` : ""}.
      </p>
      <button onClick={reset} className="mt-4 rounded-lg bg-primary px-4 py-2 font-medium text-on-primary">
        Coba lagi
      </button>
    </div>
  );
}
