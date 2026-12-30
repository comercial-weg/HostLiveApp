import { TAHAP_LABEL, TAHAP_TONE, TahapBayar } from "@/lib/domain/payment-tahap";
import { Badge, cx } from "@/components/ui";

const URUT: TahapBayar[] = ["draf", "diajukan", "disetujui", "dibayar"];

export function TahapBadge({ tahap }: { tahap: TahapBayar }) {
  return <Badge tone={TAHAP_TONE[tahap]}>{TAHAP_LABEL[tahap]}</Badge>;
}

/** Alur status pembayaran: Draf → Diajukan → (Dikembalikan) → Disetujui → Dibayar. */
export function TahapStepper({ tahap }: { tahap: TahapBayar }) {
  const idx = tahap === "dikembalikan" ? 0 : URUT.indexOf(tahap);
  return (
    <ol className="flex flex-wrap items-center gap-1 text-xs" aria-label="Alur status pembayaran">
      {URUT.map((t, i) => (
        <li key={t} className="flex items-center gap-1">
          <span className={cx("rounded-full px-2.5 py-1 font-medium", i < idx ? "bg-emerald-100 text-emerald-800" : i === idx ? (tahap === "dikembalikan" ? "bg-rose-100 text-rose-800" : "bg-primary text-on-primary") : "bg-slate-100 text-slate-500")}>
            {i === 0 && tahap === "dikembalikan" ? "Dikembalikan" : TAHAP_LABEL[t]}
          </span>
          {i < URUT.length - 1 && <span className="text-slate-300">→</span>}
        </li>
      ))}
    </ol>
  );
}
