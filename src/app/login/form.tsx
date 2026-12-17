"use client";
import { Form, Submit } from "@/components/form";
import { Field, input } from "@/components/ui";
import { loginAction } from "./actions";

export function LoginForm() {
  return (
    <Form action={loginAction} className="space-y-3">
      <Field label="Nomor WhatsApp atau email">
        <input name="identifier" className={input} autoComplete="username" required placeholder="08xx atau nama@email.com" />
      </Field>
      <Field label="Password">
        <input name="password" type="password" className={input} autoComplete="current-password" required />
      </Field>
      <Submit className="w-full">Masuk</Submit>
    </Form>
  );
}
