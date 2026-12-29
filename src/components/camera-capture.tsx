"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { captureTokenAction, submitAttendanceAction } from "@/app/(app)/sesi/actions";
import type { CaptureToken } from "@/lib/domain/attendance";
import { btn, cx, input } from "./ui";

export type WatermarkInfo = { nama: string; peran: string; sesi: string; studio: string; koordinat: string };

function deviceId() {
  let id = localStorage.getItem("hl_device_id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("hl_device_id", id);
  }
  return id;
}

function fmtWib(iso: string) {
  return (
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).format(new Date(iso)) + " WIB"
  );
}

/**
 * Kamera depan langsung di aplikasi (tanpa unggah galeri). Watermark berisi
 * nama, peran, sesi, waktu server WIB, studio + koordinat, jenis absen, dan
 * kode unik dari server.
 */
export function CameraCapture({
  assignmentId,
  jenis,
  info,
  onClose,
}: {
  assignmentId: string;
  jenis: "masuk" | "pulang";
  info: WatermarkInfo;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [pos, setPos] = useState<GeolocationPosition | null>(null);
  const [geoErr, setGeoErr] = useState("");
  const [camErr, setCamErr] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [token, setToken] = useState<CaptureToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [needReason, setNeedReason] = useState<{ jarak: number; radius: number } | null>(null);
  const [alasan, setAlasan] = useState("");
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        streamRef.current = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          videoRef.current.play().catch(() => undefined);
        }
      })
      .catch((e) => setCamErr("Kamera tidak bisa dibuka: " + (e?.message ?? e) + ". Izinkan akses kamera, atau minta Koordinator mencatat absen manual."));
    if (!navigator.mediaDevices) setCamErr("Browser tidak mendukung kamera.");
    const watch = navigator.geolocation?.watchPosition(
      (p) => {
        setPos(p);
        setGeoErr("");
      },
      (e) => setGeoErr("Lokasi tidak tersedia: " + e.message + ". Aktifkan GPS dan izinkan lokasi."),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
    };
  }, []);

  async function capture() {
    setError("");
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return setError("Kamera belum siap.");
    setBusy(true);
    try {
      const t = await captureTokenAction(assignmentId, jenis);
      const scale = Math.min(1, 1024 / Math.max(v.videoWidth, v.videoHeight));
      const w = Math.round(v.videoWidth * scale);
      const h = Math.round(v.videoHeight * scale);
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(v, 0, 0, w, h);
      const gps = pos ? `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)} (±${Math.round(pos.coords.accuracy)} m)` : "GPS -";
      const lines = [
        `${jenis === "masuk" ? "MASUK" : "PULANG"} · ${info.nama} (${info.peran})`,
        info.sesi,
        fmtWib(t.serverTime),
        info.studio + (info.koordinat ? ` · ${info.koordinat}` : ""),
        `HP: ${gps}`,
        `Kode: ${t.code}`,
      ];
      const fs = Math.max(12, Math.round(w / 40));
      ctx.font = `600 ${fs}px sans-serif`;
      const lh = fs * 1.3;
      const boxH = lh * lines.length + fs;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.fillRect(0, h - boxH, w, boxH);
      ctx.fillStyle = "#fff";
      lines.forEach((l, i) => ctx.fillText(l, fs / 2, h - boxH + fs * 0.6 + lh * (i + 0.8), w - fs));
      setToken(t);
      setPhoto(c.toDataURL("image/jpeg", 0.6));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!photo || !token) return;
    if (!pos) return setError("Menunggu lokasi GPS…");
    setBusy(true);
    setError("");
    const res = await submitAttendanceAction(assignmentId, jenis, {
      photoDataUrl: photo,
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      deviceId: deviceId(),
      capture: token,
      alasan: alasan || undefined,
    });
    setBusy(false);
    if ("needReason" in res && res.needReason) {
      setNeedReason({ jarak: res.jarak, radius: res.radius });
      return;
    }
    if (!res.ok) {
      setError("error" in res ? res.error : "Gagal menyimpan absen.");
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="flex items-center justify-between px-4 py-3">
        <div className="font-semibold">{jenis === "masuk" ? "Absen masuk" : "Absen pulang"}</div>
        <button onClick={onClose} className="rounded-lg px-3 py-1 text-sm ring-1 ring-white/40">Tutup</button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={videoRef} playsInline muted onPlaying={() => setReady(true)} className={cx("h-full w-full object-contain", photo && "hidden")} />
        {photo && <img src={photo} alt="Foto absen" className="h-full w-full object-contain" />}
        <canvas ref={canvasRef} className="hidden" />
      </div>
      <div className="space-y-2 bg-slate-900 px-4 pb-6 pt-3 text-sm">
        <div className="text-xs text-slate-300">
          {pos ? `Lokasi terbaca (±${Math.round(pos.coords.accuracy)} m)` : geoErr || "Mencari lokasi GPS…"}
        </div>
        {camErr && <div className="rounded bg-rose-900/60 px-3 py-2 text-xs">{camErr}</div>}
        {error && <div className="rounded bg-rose-900/60 px-3 py-2 text-xs whitespace-pre-line">{error}</div>}
        {needReason && (
          <div className="space-y-2 rounded bg-amber-900/50 px-3 py-2 text-xs">
            <div>Anda {needReason.jarak} m dari studio (radius {needReason.radius} m). Absen tetap bisa dikirim dengan alasan, lalu disetujui Koordinator.</div>
            <textarea value={alasan} onChange={(e) => setAlasan(e.target.value)} className={cx(input, "text-slate-900")} placeholder="Alasan absen di luar lokasi" />
          </div>
        )}
        {!photo ? (
          <button onClick={capture} disabled={busy || !!camErr || !ready} className={cx(btn.primary, "w-full py-4 text-base")}>
            {busy ? "Menyiapkan…" : ready ? "Ambil foto (kamera depan)" : "Membuka kamera…"}
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => { setPhoto(null); setToken(null); setNeedReason(null); }} disabled={busy} className={cx(btn.secondary, "py-4 text-base")}>Ulangi</button>
            <button onClick={send} disabled={busy || !pos || (!!needReason && !alasan.trim())} className={cx(btn.primary, "py-4 text-base")}>
              {busy ? "Mengirim…" : jenis === "masuk" ? "Kirim absen masuk" : "Kirim absen pulang"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
