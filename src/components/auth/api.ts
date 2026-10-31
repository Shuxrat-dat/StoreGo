import type { MessageKey } from "@/lib/i18n/messages";

export type ApiResult = { ok: true; data?: unknown } | { ok: false; code: string; messageKey: MessageKey };

// Запрос JSON к /api/v1/*. Ошибки возвращаются как значение (код и ключ сообщения), не бросаются.
export async function requestJson(
  method: "POST" | "PATCH",
  path: string,
  body: unknown,
): Promise<ApiResult> {
  try {
    const res = await fetch(`/api/v1/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return { ok: true, data: await res.json().catch(() => null) };
    const data = await res.json().catch(() => null);
    const code: string = data?.error?.code ?? "INTERNAL";
    return { ok: false, code, messageKey: BY_CODE[code] ?? "error.unknown" };
  } catch {
    return { ok: false, code: "NETWORK", messageKey: "error.network" };
  }
}

export const postAuth = (path: string, body: unknown) => requestJson("POST", `auth/${path}`, body);

const BY_CODE: Record<string, MessageKey> = {
  UNAUTHENTICATED: "error.invalidCredentials",
  RATE_LIMITED: "error.rateLimited",
  CONFLICT: "error.loginTaken",
  VALIDATION_ERROR: "error.validation",
  FORBIDDEN: "error.forbidden",
  NOT_FOUND: "error.notFound",
};
