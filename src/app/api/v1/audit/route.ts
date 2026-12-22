import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listAudit } from "@/modules/audit/service";

// GET /api/v1/audit?userId=&action=&from=&to=&before=&limit= — журнал действий (владелец и администратор).
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json(await listAudit(user, query));
  });
}
