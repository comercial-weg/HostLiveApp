"use client";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { btn } from "@/components/ui";
import { approveManyAction } from "./actions";

function SubmitBtn() {
  const { pending } = useFormStatus();
  return <button className={btn.primary} disabled={pending}>{pending ? "Memproses…" : "Setujui yang dicentang"}</button>;
}

/** Form setujui massal; checkbox di kartu memakai atribut form="approve-many". */
export function ApproveManyForm() {
  const [state, action] = useActionState(approveManyAction, null);
  return (
    <form id="approve-many" action={action} className="mb-3 flex flex-wrap items-center gap-2">
      <SubmitBtn />
      <span className="text-xs text-slate-500">Menyetujui = absensi terverifikasi dan bisa dihitung untuk pembayaran.</span>
      {state?.error && <span className="text-sm text-rose-700">{state.error}</span>}
      {state?.ok && state.message && <span className="text-sm text-emerald-700">{state.message}</span>}
    </form>
  );
}
