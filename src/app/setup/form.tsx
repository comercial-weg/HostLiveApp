"use client";
import { Form, Submit } from "@/components/form";
import { Field, input } from "@/components/ui";
import { setupAction } from "./actions";

export function SetupForm() {
  return (
    <Form action={setupAction} className="mt-4 space-y-3">
      <Field label="Nama lengkap Super Admin"><input name="nama" className={input} required /></Field>
      <Field label="Nomor WhatsApp"><input name="no_wa" className={input} required placeholder="08xx" /></Field>
      <Field label="Email"><input name="email" type="email" className={input} /></Field>
      <Field label="Password (min. 8 karakter)"><input name="password" type="password" minLength={8} className={input} required /></Field>
      <Field label="Kode setup" hint="Isi dengan nilai SETUP_TOKEN di env server (jika diatur).">
        <input name="token" className={input} />
      </Field>
      <Submit className="w-full">Buat database & akun</Submit>
    </Form>
  );
}
