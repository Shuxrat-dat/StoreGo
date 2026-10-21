import { adminSessionSetCookie, assertSameOrigin } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { adminLogin } from "@/modules/platform/service";

export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    const { token, expiresAt, admin } = await adminLogin(await readJson(request));
    return Response.json({ admin }, { headers: { "Set-Cookie": adminSessionSetCookie(token, expiresAt) } });
  });
}
