import { handle } from "@/lib/errors";
import { readSessionToken, sessionClearCookie } from "@/lib/session-cookie";
import { logout } from "@/modules/auth/service";

export function POST(request: Request) {
  return handle(async () => {
    await logout(readSessionToken(request));
    return new Response(null, { status: 204, headers: { "Set-Cookie": sessionClearCookie() } });
  });
}
