"use client";

import { KeyRound } from "lucide-react";
import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import { logoutRequest, reloginRequest } from "./session-api";
import { Modal, primaryBtn } from "./shift-dialogs";

const fieldCls = "h-11 w-full rounded-lg border border-pos-line bg-white px-3 text-base outline-none focus:border-pos-primary";

// Сессия истекла (12 часов от входа): окно входа поверх кассы. Корзина, принятая сумма и смена остаются как были.
// Войти нужно тем же пользователем, чья смена открыта; иначе вход отменяется и показывается подсказка.
export function SessionExpiredDialog({ userId, userName, onRestored }: { userId: string; userName: string; onRestored: () => void }) {
  const { t } = useT();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!login.trim() || !password) return setError(t("error.invalidCredentials"));
    setError(undefined);
    setPending(true);
    const result = await reloginRequest(login.trim(), password);
    setPassword("");
    if (!result.ok) {
      setPending(false);
      return setError(t(result.messageKey));
    }
    if (result.userId !== userId) {
      await logoutRequest();
      setPending(false);
      return setError(t("pos.session.error.otherUser", { name: userName }));
    }
    setPending(false);
    onRestored();
  }

  return (
    <Modal icon={<KeyRound className="size-5" aria-hidden />} title={t("pos.session.title")} hint={t("pos.session.hint", { name: userName })} top>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("pos.session.login")}
          <input
            type="text"
            autoComplete="username"
            autoFocus
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            disabled={pending}
            className={fieldCls}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("pos.session.password")}
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={pending}
            className={fieldCls}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm font-medium text-pos-danger">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending} className={primaryBtn}>
          {t("pos.session.submit")}
        </button>
      </form>
    </Modal>
  );
}
