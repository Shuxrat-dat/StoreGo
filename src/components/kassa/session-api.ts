import type { MessageKey } from "@/lib/i18n/messages";

// Повторный вход на кассе, когда сессия истекла (она живёт 12 часов от входа). Окно входа остаётся поверх кассы,
// поэтому корзина, принятая сумма и выбранные товары не теряются. Пароль уходит только на сервер StoreGo и нигде не сохраняется.

export type ReloginResult =
  | { ok: true; userId: string }
  | { ok: false; messageKey: MessageKey };

// Разбор ответа POST /api/v1/auth/login (чистая функция: проверяется тестами).
export function classifyLogin(status: number, data: unknown): ReloginResult {
  if (status >= 200 && status < 300) {
    const id = (data as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === "string" && id ? { ok: true, userId: id } : { ok: false, messageKey: "error.unknown" };
  }
  if (status === 429) return { ok: false, messageKey: "error.rateLimited" };
  if (status === 401 || status === 422) return { ok: false, messageKey: "error.invalidCredentials" };
  return { ok: false, messageKey: "error.unknown" };
}

export async function reloginRequest(login: string, password: string): Promise<ReloginResult> {
  try {
    const res = await fetch("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ login, password }),
    });
    return classifyLogin(res.status, await res.json().catch(() => null));
  } catch {
    return { ok: false, messageKey: "error.network" };
  }
}

// Если вошёл другой пользователь, его сессию закрываем: касса продолжает работать только под тем, чья смена открыта.
export async function logoutRequest(): Promise<void> {
  try {
    await fetch("/api/v1/auth/logout", { method: "POST" });
  } catch {
    /* сессия и так закроется по сроку */
  }
}
