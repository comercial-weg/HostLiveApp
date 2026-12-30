/**
 * Ikon & ornamen live streaming (Dokumen Revisi poin 8–9).
 * Satu ikon per fungsi, dipakai konsisten di seluruh aplikasi.
 */
import type { ReactNode } from "react";
import {
  Mic, Settings2, Video, CalendarDays, Clock, Eye, Heart, ShoppingCart, TrendingUp, BadgeCheck,
  AlertTriangle, CheckCircle2, UserX, Users, Radio, Coffee, Wallet, ClipboardCheck, FileText,
} from "lucide-react";
import { SLOT_KELAS, type SlotKelas } from "@/lib/domain/slot";

export const Ikon = {
  host: Mic, op: Settings2, sesi: Video, studio: Video, jadwal: CalendarDays, jam: Clock,
  penonton: Eye, likes: Heart, keranjang: ShoppingCart, gmv: TrendingUp, senior: BadgeCheck,
  peringatan: AlertTriangle, ok: CheckCircle2, kosong: UserX, orang: Users, live: Radio, standby: Coffee,
  fee: Wallet, approval: ClipboardCheck, dokumen: FileText,
} as const;

export function IconLabel({ icon: I, children, className }: { icon: (typeof Ikon)[keyof typeof Ikon]; children: ReactNode; className?: string }) {
  return (
    <span className={"inline-flex items-center gap-1 " + (className ?? "")}>
      <I className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

/** Badge "LIVE" merah berdenyut: hanya untuk sesi yang sedang berjalan. */
export function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
      </span>
      Live
    </span>
  );
}

export function SlotChip({ kelas }: { kelas: SlotKelas }) {
  const k = SLOT_KELAS[kelas];
  const I = kelas === "kosong" ? AlertTriangle : kelas === "tanpa_host" ? UserX : kelas === "batal" ? null : CheckCircle2;
  return (
    <span className={"inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 " + k.chip}>
      {I && <I className="h-3 w-3" aria-hidden />}
      {k.label}
    </span>
  );
}

/** Aksen platform: TikTok hitam–cyan–magenta, Shopee oranye, lainnya netral. */
export function platformAksen(nama: string) {
  const n = nama.toLowerCase();
  if (n.includes("tiktok")) return { chip: "bg-slate-900 text-white ring-1 ring-cyan-400 shadow-[2px_0_0_0_#ec4899]", garis: "border-l-slate-900" };
  if (n.includes("shopee")) return { chip: "bg-orange-500 text-white ring-1 ring-orange-600", garis: "border-l-orange-500" };
  return { chip: "bg-slate-100 text-slate-700 ring-1 ring-slate-200", garis: "border-l-slate-300" };
}

export function PlatformChip({ nama }: { nama: string }) {
  return <span className={"inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-semibold " + platformAksen(nama).chip}>{nama}</span>;
}

/** Avatar inisial: identitas orang. */
export function Avatar({ nama, size = "sm", seed, foto }: { nama: string; size?: "sm" | "md" | "lg"; seed?: string; foto?: string }) {
  const dimFoto = size === "lg" ? "h-20 w-20" : size === "md" ? "h-8 w-8" : "h-5 w-5";
  // eslint-disable-next-line @next/next/no-img-element
  if (foto) return <img src={foto} alt="" className={"shrink-0 rounded-full object-cover " + dimFoto} />;
  const ini = nama.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
  let h = 0;
  for (const c of seed ?? nama) h = (h * 31 + c.charCodeAt(0)) % 360;
  const dim = size === "lg" ? "h-20 w-20 text-2xl" : size === "md" ? "h-8 w-8 text-xs" : "h-5 w-5 text-[9px]";
  return (
    <span className={"inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white " + dim} style={{ backgroundColor: `hsl(${h} 55% 45%)` }} aria-hidden>
      {ini}
    </span>
  );
}

export function Orang({ nama }: { nama: string }) {
  return <span className="inline-flex items-center gap-1"><Avatar nama={nama} />{nama}</span>;
}

/** Warna tetap per orang (poin 10: chip nama berwarna seperti di sheet tim). */
export function warnaOrang(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { backgroundColor: `hsl(${h} 75% 92%)`, color: `hsl(${h} 55% 28%)`, borderColor: `hsl(${h} 45% 72%)` };
}

/** Chip nama berwarna + avatar inisial + ikon peran (mic HOST, gear OP). */
export function ChipOrang({
  nama, seed, peran, porsi, bentrok, sorot, redup, baru,
}: { nama: string; seed?: string; peran: "host" | "op"; porsi?: number | null; bentrok?: string; sorot?: boolean; redup?: boolean; baru?: boolean }) {
  const I = peran === "host" ? Mic : Settings2;
  return (
    <span
      className={
        "inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 text-[11px] font-semibold leading-tight " +
        (bentrok ? "outline outline-2 outline-offset-1 outline-rose-500 " : "") +
        (sorot ? "ring-2 ring-yellow-400 ring-offset-1 " : "") +
        (redup ? "opacity-40" : "")
      }
      style={warnaOrang(seed ?? nama)}
      title={`${peran.toUpperCase()} · ${nama}${porsi ? ` · ${porsi} jam` : ""}${bentrok ? ` · BENTROK dengan ${bentrok}` : ""}${baru ? " · ditugaskan setelah jadwal terbit" : ""}`}
    >
      <Avatar nama={nama} seed={seed} />
      <I className="h-3 w-3 shrink-0 opacity-70" aria-label={peran === "host" ? "Host" : "OP"} />
      <span className="truncate">{nama}</span>
      {porsi ? <span className="font-normal opacity-80">({porsi.toLocaleString("id-ID")}j)</span> : null}
      {bentrok ? <AlertTriangle className="h-3 w-3 shrink-0 text-rose-600" aria-label="Bentrok" /> : null}
      {baru ? <span className="rounded bg-primary px-1 text-[9px] font-bold uppercase text-on-primary" aria-label="Baru setelah terbit">baru</span> : null}
    </span>
  );
}

/** Label platform pendek (Brief UI/UX 5): TT TikTok Shop hitam, SP Shopee oranye. Platform bukan warna blok. */
export function PlatformTag({ nama, kode }: { nama: string; kode?: string }) {
  const k = (kode || nama).toLowerCase();
  const tt = k.includes("tiktok");
  const sp = k.includes("shopee");
  const label = tt ? "TT" : sp ? "SP" : nama.slice(0, 2).toUpperCase();
  return (
    <span title={nama} className={"inline-flex items-center rounded px-1 text-[10px] font-bold leading-4 text-white " + (tt ? "bg-slate-900" : sp ? "bg-orange-600" : "bg-slate-500")}>
      {label}
      <span className="sr-only"> {nama}</span>
    </span>
  );
}
