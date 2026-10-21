"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormField } from "@/components/auth/form-field";
import { Button } from "@/components/ui/button";
import { adminRequest, type AdminErrorKey } from "./admin-api";

export type AdminLoginLabels = {
  title: string;
  login: string;
  password: string;
  submit: string;
  required: string;
  errors: Record<AdminErrorKey, string>;
};

export function AdminLoginForm({ labels }: { labels: AdminLoginLabels }) {
  const router = useRouter();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ login?: string; password?: string; form?: string }>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!login.trim()) next.login = labels.required;
    if (!password) next.password = labels.required;
    setErrors(next);
    if (next.login || next.password) return;

    setPending(true);
    const result = await adminRequest("POST", "auth/login", { login, password }, "login");
    if (result.ok) {
      router.replace("/admin/leads");
      router.refresh();
      return;
    }
    setErrors({ form: labels.errors[result.errorKey] });
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold">{labels.title}</h1>
      <FormField id="login" label={labels.login} autoComplete="username" value={login} onChange={setLogin} error={errors.login} disabled={pending} />
      <FormField
        id="password"
        label={labels.password}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        error={errors.password}
        disabled={pending}
      />
      {errors.form && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {errors.form}
        </p>
      )}
      <Button type="submit" disabled={pending} className="h-12 text-base">
        {labels.submit}
      </Button>
    </form>
  );
}
