"use client";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * HP (Brief UI/UX bagian 5): tabel lebar tampil sebagai kartu. Setiap sel diberi
 * label dari judul kolomnya (data-label) agar CSS `[data-cards]` bisa menulisnya
 * di kiri nilai. Tanpa JavaScript tabel tetap bisa digeser seperti biasa.
 */
export function TableCards({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const label = () => {
      const heads = [...root.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
      root.querySelectorAll("tbody tr").forEach((tr) => {
        let col = 0;
        for (const td of tr.children) {
          const h = heads[col] ?? "";
          if (td.getAttribute("data-label") !== h) td.setAttribute("data-label", h);
          col += (td as HTMLTableCellElement).colSpan || 1;
        }
      });
      root.setAttribute("data-cards", "");
    };
    label();
    const mo = new MutationObserver(label);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return <div ref={ref}>{children}</div>;
}
