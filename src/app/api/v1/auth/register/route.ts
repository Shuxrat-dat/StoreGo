import { handle, readJson } from "@/lib/errors";
import { sessionSetCookie } from "@/lib/session-cookie";
import { register } from "@/modules/auth/service";

export function POST(request: Request) {
  return handle(async () => {
    const { token, expiresAt, user } = await register(await readJson(request));
    return Response.json(
      { user },
      { status: 201, headers: { "Set-Cookie": sessionSetCookie(token, expiresAt) } },
    );
  });
}
