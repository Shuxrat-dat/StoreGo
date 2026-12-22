import { readAdminToken } from "@/lib/admin-session-cookie";
import { handle } from "@/lib/errors";
import { listLeads } from "@/modules/platform/service";

export function GET(request: Request) {
  return handle(async () => {
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json(await listLeads(readAdminToken(request), query));
  });
}
