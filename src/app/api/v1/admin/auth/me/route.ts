import { readAdminToken } from "@/lib/admin-session-cookie";
import { handle } from "@/lib/errors";
import { getCurrentAdmin } from "@/modules/platform/service";

export function GET(request: Request) {
  return handle(async () => Response.json({ admin: await getCurrentAdmin(readAdminToken(request)) }));
}
