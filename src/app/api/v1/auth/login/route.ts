import { handle, readJson } from "@/lib/errors";
import { sessionSetCookie } from "@/lib/session-cookie";
import { login } from "@/modules/auth/service";

export function POST(request: Request) {
  return handle(async () => {
    const { token, expiresAt, user } = await login(await readJson(request));
    return Response.json({ user }, { headers: { "Set-Cookie": sessionSetCookie(token, expiresAt) } });
  });
}
