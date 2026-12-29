"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Angka beranda diperbarui otomatis tanpa muat ulang halaman (Brief UI/UX D2). */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
