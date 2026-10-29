"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/client";
import { normalizeLogin } from "@/modules/auth/schema";
import { postAuth } from "./api";
import { FormField } from "./form-field";

// returnTo — проверенный адрес возврата (ярлык кассы ведёт на /pos); без него «/» отправит по роли.
export function LoginForm({ showRegister = true, returnTo = null }: { showRegister?: boolean; returnTo?: string | null }) {
  const router = useRouter();
  const { t } = useT();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ login?: string; password?: string; form?: string }>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!normalizeLogin(login)) next.login = t("error.field.login");
    if (!password) next.password = t("error.field.required");
    setErrors(next);
    if (next.login || next.password) return;

    setPending(true);
    const result = await postAuth("login", { login, password });
    if (result.ok) {
      router.replace(returnTo ?? "/");
      router.refresh();
      return;
    }
    setErrors({ form: t(result.messageKey) });
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold">{t("auth.login.title")}</h1>
      <FormField
        id="login"
        label={t("field.login")}
        autoComplete="username"
        value={login}
        onChange={setLogin}
        error={errors.login}
        disabled={pending}
      />
      <FormField
        id="password"
        label={t("field.password")}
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
        {t("auth.login.submit")}
      </Button>
      {showRegister && (
        <Link href="/register" className="text-center text-sm underline underline-offset-4">
          {t("auth.login.toRegister")}
        </Link>
      )}
    </form>
  );
}
