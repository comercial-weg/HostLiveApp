"use client";
import { useState } from "react";
import { btn } from "@/components/ui";

/** Mengisi field lat/lng di form dengan lokasi perangkat saat ini. */
export function LocateButton() {
  const [msg, setMsg] = useState("");
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        className={btn.secondary}
        onClick={(e) => {
          const form = (e.currentTarget as HTMLButtonElement).form;
          if (!navigator.geolocation) return setMsg("Browser tidak mendukung lokasi.");
          setMsg("Mengambil lokasi…");
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const lat = form?.elements.namedItem("lat") as HTMLInputElement | null;
              const lng = form?.elements.namedItem("lng") as HTMLInputElement | null;
              if (lat) lat.value = pos.coords.latitude.toFixed(6);
              if (lng) lng.value = pos.coords.longitude.toFixed(6);
              setMsg(`Lokasi terisi (akurasi ±${Math.round(pos.coords.accuracy)} m).`);
            },
            (err) => setMsg("Gagal mengambil lokasi: " + err.message),
            { enableHighAccuracy: true, timeout: 15000 },
          );
        }}
      >
        📍 Ambil lokasi saya
      </button>
      {msg && <span className="text-xs text-slate-500">{msg}</span>}
    </div>
  );
}
