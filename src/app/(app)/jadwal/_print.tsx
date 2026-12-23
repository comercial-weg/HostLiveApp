"use client";
import { btn } from "@/components/ui";

/** Cetak tabel jadwal (pilih "Simpan sebagai PDF" di dialog cetak untuk PDF). */
export function PrintButton() {
  return (
    <button type="button" className={btn.secondary} onClick={() => window.print()}>
      Cetak / PDF
    </button>
  );
}
