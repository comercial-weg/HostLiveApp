"use client";

/** Cadangan terakhir bila tata letak utama ikut gagal. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="id">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#f8fafc", padding: 24 }}>
        <div style={{ maxWidth: 440, margin: "64px auto", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 16, padding: 24 }}>
          <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>Aplikasi belum bisa dimuat</h1>
          <p style={{ color: "#475569", fontSize: 14 }}>
            Kemungkinan Google Sheets sedang membatasi akses. Tunggu sebentar lalu coba lagi.
            {error.digest ? ` (kode ${error.digest})` : ""}
          </p>
          <button onClick={reset} style={{ background: "#4f46e5", color: "#fff", border: 0, borderRadius: 8, padding: "8px 16px", fontWeight: 600 }}>
            Coba lagi
          </button>
        </div>
      </body>
    </html>
  );
}
