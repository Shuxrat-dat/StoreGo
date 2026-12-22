"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { MIN_PASSWORD_LENGTH, normalizeLogin } from "@/modules/auth/schema";
import { postAuth } from "./api";
import { FormField } from "./form-field";

type Values = { tenantName: string; storeName: string; fullName: string; login: string; password: string };
type Errors = Partial<Record<keyof Values | "form", string>>;

export function RegisterForm() {
  const router = useRouter();
  const { t } = useT();
  const [values, setValues] = useState<Values>({
    tenantName: "",
    storeName: "",
    fullName: "",
    login: "",
    password: "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  const set = (key: keyof Values) => (value: string) => setValues((v) => ({ ...v, [key]: value }));

  function validate(): Errors {
    const next: Errors = {};
    for (const key of ["tenantName", "storeName", "fullName"] as const) {
      if (!values[key].trim()) next[key] = t("error.field.required");
    }
    if (!normalizeLogin(values.login)) next.login = t("error.field.login");
    if (values.password.length < MIN_PASSWORD_LENGTH) next.password = t("error.field.password");
    return next;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setPending(true);
    const result = await postAuth("register", values);
    if (result.ok) {
      router.replace("/app");
      router.refresh();
      return;
    }
    setErrors(result.code === "CONFLICT" ? { login: t(result.messageKey) } : { form: t(result.messageKey) });
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold">{t("auth.register.title")}</h1>
      <FormField
        id="tenantName"
        label={t("field.tenantName")}
        value={values.tenantName}
        onChange={set("tenantName")}
        error={errors.tenantName}
        disabled={pending}
      />
      <FormField
        id="storeName"
        label={t("field.storeName")}
        value={values.storeName}
        onChange={set("storeName")}
        error={errors.storeName}
        disabled={pending}
      />
      <FormField
        id="fullName"
        label={t("field.fullName")}
        autoComplete="name"
        value={values.fullName}
        onChange={set("fullName")}
        error={errors.fullName}
        disabled={pending}
      />
      <FormField
        id="login"
        label={t("field.login")}
        hint={t("field.loginHint")}
        autoComplete="username"
        value={values.login}
        onChange={set("login")}
        error={errors.login}
        disabled={pending}
      />
      <FormField
        id="password"
        label={t("field.password")}
        hint={t("field.passwordHint")}
        type="password"
        autoComplete="new-password"
        value={values.password}
        onChange={set("password")}
        error={errors.password}
        disabled={pending}
      />
      {errors.form && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          {errors.form}
        </p>
      )}
      <Button type="submit" disabled={pending} className="h-12 text-base">
        {t("auth.register.submit")}
      </Button>
      <Link href="/login" className="text-center text-sm underline underline-offset-4">
        {t("auth.register.toLogin")}
      </Link>
    </form>
  );
}
