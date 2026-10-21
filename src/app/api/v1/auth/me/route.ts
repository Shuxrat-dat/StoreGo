import { handle } from "@/lib/errors";
import { permissionsFor } from "@/lib/permissions";
import { readSessionToken } from "@/lib/session-cookie";
import { getCurrentUser } from "@/modules/auth/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await getCurrentUser(readSessionToken(request));
    return Response.json({ user, permissions: permissionsFor(user) });
  });
}
