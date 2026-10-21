import { adminSessionClearCookie, assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle } from "@/lib/errors";
import { adminLogout } from "@/modules/platform/service";

export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    await adminLogout(readAdminToken(request));
    return Response.json({ ok: true }, { headers: { "Set-Cookie": adminSessionClearCookie() } });
  });
}
