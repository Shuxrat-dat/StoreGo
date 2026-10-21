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

function cookie(value: string, extra: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}${extra}`;
}

export function sessionSetCookie(token: string, expiresAt: Date) {
  return cookie(token, `; Expires=${expiresAt.toUTCString()}`);
}

export function sessionClearCookie() {
  return cookie("", "; Max-Age=0");
}
