export type AdminErrorKey =
  | "invalid"
  | "locked"
  | "network"
  | "generic"
  | "origin"
  | "conflict"
  | "phoneOpen"
  | "notFound"
  | "unauth";

export type AdminApiResult = { ok: true } | { ok: false; errorKey: AdminErrorKey };

// Запрос JSON к /api/v1/admin/*. Ошибки возвращаются как значение (ключ для подписи), не бросаются.
// context "login": 401 означает неверные данные входа, а не истёкшую сессию.
export async function adminRequest(
  method: "POST" | "PATCH",
  path: string,
  body?: unknown,
  context: "login" | "action" = "action",
): Promise<AdminApiResult> {
  try {
    const res = await fetch(`/api/v1/admin/${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => null);
    const code: string | undefined = data?.error?.code;
    const message: string = data?.error?.message ?? "";
    if (code === "UNAUTHENTICATED") return { ok: false, errorKey: context === "login" ? "invalid" : "unauth" };
    if (code === "RATE_LIMITED") return { ok: false, errorKey: "locked" };
    if (code === "FORBIDDEN") return { ok: false, errorKey: "origin" };
    if (code === "CONFLICT") return { ok: false, errorKey: message.includes("open lead") ? "phoneOpen" : "conflict" };
    if (code === "NOT_FOUND") return { ok: false, errorKey: "notFound" };
    return { ok: false, errorKey: "generic" };
  } catch {
    return { ok: false, errorKey: "network" };
  }
}
