import { EVENT_NAMA, EventLabel } from "@/lib/domain/event-label";

/** Spesifikasi L3: highlight sesi Payday/Twindate. */
export function EventBadge({ label }: { label: EventLabel }) {
  if (!label) return null;
  return (
    <span className={`ml-1.5 inline-flex rounded-full px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide ${label === "payday" ? "bg-amber-100 text-amber-800" : "bg-pink-100 text-pink-800"}`}>
      {EVENT_NAMA[label]}
    </span>
  );
}
