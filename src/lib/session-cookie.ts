export const SESSION_COOKIE = "session";

export function readSessionToken(request: Request): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=") || undefined;
  }
  return undefined;
}

// Secure по умолчанию в production. SESSION_COOKIE_SECURE=false разрешает вход по http (касса и телефон в закрытой сети
// магазина без HTTPS): браузер иначе не сохранит такой cookie. Это осознанный риск, см. docs/DECISIONS.md.
export function sessionCookieSecure(env: Record<string, string | undefined> = process.env): boolean {
  if (env.SESSION_COOKIE_SECURE === "true") return true;
  if (env.SESSION_COOKIE_SECURE === "false") return false;
  return env.NODE_ENV === "production";
}

function cookie(value: string, extra: string) {
  const secure = sessionCookieSecure() ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}${extra}`;
}

export function sessionSetCookie(token: string, expiresAt: Date) {
  return cookie(token, `; Expires=${expiresAt.toUTCString()}`);
}

export function sessionClearCookie() {
  return cookie("", "; Max-Age=0");
}
