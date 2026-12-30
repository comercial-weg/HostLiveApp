"use client";
import { useState } from "react";
import { Camera, LogIn, LogOut } from "lucide-react";
import { CameraCapture, WatermarkInfo } from "@/components/camera-capture";
import { btn, cx } from "@/components/ui";

/**
 * Tombol absen masuk/pulang. Absen pulang sebelum jam selesai dikurangi
 * toleransi meminta konfirmasi dulu (Brief UI/UX M3 butir 7).
 */
export function CheckButton({
  assignmentId, jenis, info, label, className, selesaiAt, toleransiMenit = 10,
}: {
  assignmentId: string;
  jenis: "masuk" | "pulang";
  info: WatermarkInfo;
  label?: string;
  className?: string;
  selesaiAt?: string;
  toleransiMenit?: number;
}) {
  const [open, setOpen] = useState(false);
  const I = jenis === "masuk" ? LogIn : LogOut;
  function start() {
    if (jenis === "pulang" && selesaiAt) {
      const sisa = Math.round((new Date(selesaiAt).getTime() - Date.now()) / 60_000);
      if (sisa > toleransiMenit && !window.confirm(`Sesi baru selesai ${sisa} menit lagi. Absen pulang sekarang akan tercatat pulang lebih awal. Lanjutkan?`)) return;
    }
    setOpen(true);
  }
  return (
    <>
      <button type="button" onClick={start} className={cx(jenis === "masuk" ? btn.primary : btn.danger, className ?? "w-full py-4 text-base")}>
        <I className="h-5 w-5" aria-hidden /> {label ?? (jenis === "masuk" ? "Absen masuk" : "Absen pulang")}
        <Camera className="h-4 w-4 opacity-70" aria-hidden />
      </button>
      {open && <CameraCapture assignmentId={assignmentId} jenis={jenis} info={info} onClose={() => setOpen(false)} />}
    </>
  );
}
