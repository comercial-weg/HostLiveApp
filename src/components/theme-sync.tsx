"use client";
import { useEffect } from "react";

/**
 * Menyamakan tema perangkat dengan tema tersimpan di akun (mis. dipilih di HP,
 * lalu membuka laptop). Hanya dipasang bila cookie perangkat berbeda.
 */
export function ThemeSync({ tema }: { tema: string }) {
  useEffect(() => {
    document.documentElement.dataset.theme = tema;
    document.cookie = `hl_tema=${tema}; path=/; max-age=${365 * 24 * 3600}; samesite=lax`;
  }, [tema]);
  return null;
}
