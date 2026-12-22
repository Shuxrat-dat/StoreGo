import { AppError } from "@/lib/errors";

export const ADMIN_SESSION_COOKIE = "admin_session";

export function readAdminToken(request: Request): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === ADMIN_SESSION_COOKIE) return rest.join("=") || undefined;
  }
  return undefined;
}

// SameSite=Strict: cookie не уходит с запросов других сайтов (защита от CSRF вместе с проверкой Origin).
function cookie(value: string, extra: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${ADMIN_SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict${secure}${extra}`;
}

export function adminSessionSetCookie(token: string, expiresAt: Date) {
  return cookie(token, `; Expires=${expiresAt.toUTCString()}`);
}

export function adminSessionClearCookie() {
  return cookie("", "; Max-Age=0");
}

// Изменяющие запросы админки: заголовок Origin обязателен и должен совпадать с хостом приложения
// (за обратным прокси хост берётся из X-Forwarded-Host).
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) throw new AppError("FORBIDDEN", "Origin header is required");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new AppError("FORBIDDEN", "Invalid origin");
  }
  const expected = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  if (originHost !== expected) throw new AppError("FORBIDDEN", "Cross-origin request rejected");
}
