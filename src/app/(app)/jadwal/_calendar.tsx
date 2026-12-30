"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { GripVertical } from "lucide-react";
import { btn, cx, input } from "@/components/ui";
import { assignAction, assignManyAction } from "./actions";

export type PanelHost = { id: string; nama: string; status_kerja: string; jam: number; batas: number; ket: "kosong" | "sibuk" | "izin"; izinText?: string };

const DRAG = "text/hl-user";

/**
 * Panel host di kiri kalender (Brief UI/UX D1/F6): tarik nama ke slot, atau
 * centang beberapa slot lalu tugaskan satu host sekaligus. Titik status selalu
 * disertai teks (kosong/sibuk/izin).
 */
export function HostPanel({ hosts }: { hosts: PanelHost[] }) {
  const [state, action] = useActionState(assignManyAction, null);
  const [count, setCount] = useState(0);
  const [q, setQ] = useState("");
  useEffect(() => {
    const upd = () => setCount(document.querySelectorAll('input[form="bulk-assign"][name="session_ids"]:checked').length);
    document.addEventListener("change", upd);
    upd();
    return () => document.removeEventListener("change", upd);
  }, [state]);
  const shown = hosts.filter((h) => !q || h.nama.toLowerCase().includes(q.toLowerCase()));
  const dot = { kosong: "bg-emerald-500", sibuk: "bg-amber-500", izin: "bg-slate-400" };
  return (
    <aside className="no-print rounded-xl border border-slate-200 bg-white p-3">
      <div className="text-sm font-semibold">Host</div>
      <p className="mb-2 text-xs text-slate-500">Tarik ke slot kosong, atau centang slot di tabel lalu tugaskan sekaligus.</p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari host" className={cx(input, "mb-2")} aria-label="Cari host" />
      <ul className="max-h-[50vh] space-y-1 overflow-auto">
        {shown.map((h) => (
          <li
            key={h.id}
            draggable
            onDragStart={(e) => { e.dataTransfer.setData(DRAG, h.id); e.dataTransfer.setData("text/plain", h.nama); e.dataTransfer.effectAllowed = "copy"; }}
            className="flex cursor-grab items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5 text-sm hover:bg-slate-50 active:cursor-grabbing"
            title={h.izinText || undefined}
          >
            <GripVertical className="h-4 w-4 shrink-0 text-slate-300" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{h.nama}</span>
              <span className="block text-[11px] text-slate-500">{h.jam.toLocaleString("id-ID", { maximumFractionDigits: 1 })}/{h.batas} jam · {h.status_kerja}</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-600"><span className={cx("h-2 w-2 rounded-full", dot[h.ket])} aria-hidden />{h.ket}</span>
          </li>
        ))}
      </ul>
      <form id="bulk-assign" action={action} className="mt-3 space-y-2 border-t border-slate-100 pt-3">
        <input type="hidden" name="peran" value="host" />
        <select name="user_id" required defaultValue="" className={input} aria-label="Host untuk slot yang dicentang">
          <option value="" disabled>— Pilih host —</option>
          {hosts.map((h) => <option key={h.id} value={h.id}>{h.nama} ({h.ket})</option>)}
        </select>
        <input name="alasan" className={input} placeholder="Alasan pengecualian (opsional)" />
        <BulkSubmit count={count} />
        {state?.error && <p className="whitespace-pre-line text-xs text-rose-700">{state.error}</p>}
        {state?.ok && state.message && <p className="whitespace-pre-line text-xs text-emerald-700">{state.message}</p>}
      </form>
    </aside>
  );
}

function BulkSubmit({ count }: { count: number }) {
  const { pending } = useFormStatus();
  return <button className={cx(btn.primary, "w-full")} disabled={pending || !count}>{pending ? "Menugaskan…" : `Tugaskan ke ${count} slot dicentang`}</button>;
}

/** Sel slot yang bisa menerima host yang ditarik dari panel. */
export function DropSlot({ sessionId, children }: { sessionId: string; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const userId = e.dataTransfer.getData(DRAG);
        if (!userId) return;
        start(async () => {
          const fd = new FormData();
          fd.set("session_id", sessionId);
          fd.set("user_id", userId);
          fd.set("peran", "host");
          const r = await assignAction(null, fd);
          if (!r?.ok) window.alert(r?.error ?? "Gagal menugaskan.");
          else if (r.message && r.message !== "Ditugaskan.") window.alert(r.message);
          router.refresh();
        });
      }}
      className={cx("rounded transition", over && "ring-2 ring-link ring-offset-1", pending && "opacity-50")}
    >
      {children}
    </div>
  );
}
