"use client";
import type { ReactNode } from "react";

/** Form filter yang langsung berlaku saat diubah (tanpa tombol Terapkan) dan tersimpan di URL. */
export function AutoForm({ action, className, children }: { action: string; className?: string; children: ReactNode }) {
  return (
    <form
      action={action}
      className={className}
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        // Tanggal yang sedang diketik belum lengkap: tunggu sampai valid.
        if (t.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(t.value)) return;
        e.currentTarget.requestSubmit();
      }}
    >
      {children}
    </form>
  );
}
