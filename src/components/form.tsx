"use client";

import { ReactNode, createContext, startTransition, useActionState, useContext, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import type { ActionResult } from "@/lib/action";
import { btn, cx } from "./ui";

type Action = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

const PendingCtx = createContext(false);

/** Form yang memanggil server action dan menampilkan hasil/galat. */
export function Form({
  action,
  children,
  className,
  resetOnSuccess,
  confirm,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok && resetOnSuccess) ref.current?.reset();
    if (state?.redirect) router.push(state.redirect);
  }, [state, resetOnSuccess, router]);
  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        // Kirim manual (bukan lewat prop action) supaya React tidak mengosongkan
        // isian form saat validasi gagal.
        e.preventDefault();
        if (pending) return;
        if (confirm && !window.confirm(confirm)) return;
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
        const fd = new FormData(e.currentTarget, submitter);
        startTransition(() => formAction(fd));
      }}
    >
      <PendingCtx.Provider value={pending}>{children}</PendingCtx.Provider>
      {state?.error && (
        <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 whitespace-pre-line">{state.error}</div>
      )}
      {state?.ok && state.message && (
        <div className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 whitespace-pre-line">{state.message}</div>
      )}
    </form>
  );
}

export function Submit({ children, kind = "primary", className, name, value }: { children: ReactNode; kind?: keyof typeof btn; className?: string; name?: string; value?: string }) {
  const status = useFormStatus();
  const pending = useContext(PendingCtx) || status.pending;
  return (
    <button type="submit" name={name} value={value} disabled={pending} className={cx(btn[kind], className)}>
      {pending ? "Memproses…" : children}
    </button>
  );
}

/** Tombol satu aksi (misalnya Setujui) dengan input tersembunyi. */
export function ActionButton({
  action,
  fields,
  children,
  kind = "small",
  confirm,
}: {
  action: Action;
  fields: Record<string, string>;
  children: ReactNode;
  kind?: keyof typeof btn;
  confirm?: string;
}) {
  return (
    <Form action={action} confirm={confirm} className="inline-block">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Submit kind={kind}>{children}</Submit>
    </Form>
  );
}
