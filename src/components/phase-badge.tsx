import { CircleCheck, CircleX, Clock, Pencil, TriangleAlert, type LucideIcon } from "lucide-react";
import { PHASE_LABEL, PHASE_TONE, type SessionPhase } from "@/lib/domain/session-status";
import { LiveBadge } from "./icons";

const TONE = {
  gray: "bg-slate-100 text-slate-700",
  green: "bg-emerald-100 text-emerald-800",
  red: "bg-rose-100 text-rose-800",
  amber: "bg-amber-100 text-amber-900",
  blue: "bg-soft-strong text-accent-text",
  violet: "bg-violet-100 text-violet-800",
} as const;

const ICON: Partial<Record<SessionPhase, LucideIcon>> = {
  terjadwal: Clock, absen_dibuka: Clock, belum_hadir: TriangleAlert, hadir: CircleCheck, selesai: Clock,
  tidak_hadir: CircleX, menunggu_laporan: Pencil, laporan_dikembalikan: TriangleAlert, menunggu_verifikasi: TriangleAlert,
  terverifikasi: CircleCheck, batal: CircleX,
};

/** Status sesi selalu ikon + teks (Brief UI/UX bagian 12). */
export function PhaseBadge({ phase }: { phase: SessionPhase }) {
  if (phase === "live") return <LiveBadge />;
  const I = ICON[phase];
  return (
    <span className={"inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium " + TONE[PHASE_TONE[phase]]}>
      {I && <I className="h-3 w-3 shrink-0" aria-hidden />}
      {PHASE_LABEL[phase]}
    </span>
  );
}
