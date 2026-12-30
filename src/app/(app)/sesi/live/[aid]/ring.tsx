"use client";
import { useEffect, useState } from "react";

/**
 * Cincin sisa waktu sesi. Memakai selisih jam server saat halaman dimuat,
 * jadi tetap benar setelah layar terkunci atau jam HP salah (Brief M3 butir 6).
 */
export function LiveRing({ mulai, selesai, serverNow }: { mulai: string; selesai: string; serverNow: string }) {
  const [offset] = useState(() => new Date(serverNow).getTime() - Date.now());
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), 1000);
    const vis = () => setNow(Date.now() + offset);
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [offset]);
  const start = new Date(mulai).getTime();
  const end = new Date(selesai).getTime();
  const before = now < start;
  const left = Math.max(0, Math.round(((before ? start : end) - now) / 1000));
  const frac = before ? 0 : Math.min(1, Math.max(0, (now - start) / (end - start)));
  const hh = String(Math.floor(left / 3600)).padStart(2, "0");
  const mm = String(Math.floor((left % 3600) / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  const R = 108;
  const C = 2 * Math.PI * R;
  return (
    <div className="relative mx-auto h-64 w-64" role="timer" aria-live="off" aria-label={`${before ? "Mulai dalam" : "Sisa waktu"} ${hh} jam ${mm} menit`}>
      <svg viewBox="0 0 240 240" className="h-full w-full -rotate-90">
        <circle cx="120" cy="120" r={R} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="14" />
        <circle cx="120" cy="120" r={R} fill="none" stroke="var(--live-accent)" strokeWidth="14" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * frac} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-4xl font-bold tabular-nums">{hh}:{mm}:{ss}</div>
          <div className="mt-1 text-sm opacity-70">{before ? "menuju mulai" : left === 0 ? "waktu habis" : "sisa waktu"}</div>
        </div>
      </div>
    </div>
  );
}
