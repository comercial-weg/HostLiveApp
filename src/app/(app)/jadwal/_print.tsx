"use client";
import { btn } from "@/components/ui";

/** Cetak tabel jadwal langsung dari browser (tata letak landscape). */
export function PrintButton() {
  return (
    <button type="button" className={btn.secondary} onClick={() => window.print()}>
      Cetak
    </button>
  );
}
