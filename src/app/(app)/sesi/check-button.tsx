"use client";
import { useState } from "react";
import { CameraCapture, WatermarkInfo } from "@/components/camera-capture";
import { btn, cx } from "@/components/ui";

export function CheckButton({ assignmentId, jenis, info }: { assignmentId: string; jenis: "masuk" | "pulang"; info: WatermarkInfo }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className={cx(jenis === "masuk" ? btn.primary : btn.danger, "w-full py-4 text-base")}>
        📸 {jenis === "masuk" ? "Check-in" : "Check-out"}
      </button>
      {open && <CameraCapture assignmentId={assignmentId} jenis={jenis} info={info} onClose={() => setOpen(false)} />}
    </>
  );
}
