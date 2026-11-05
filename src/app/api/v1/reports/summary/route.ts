import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getOverview } from "@/modules/reports/service";

// GET /api/v1/reports/summary?from=&to= — итоги периода (владелец и администратор).
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const { range, canSeeProfit, summary } = await getOverview(user, Object.fromEntries(new URL(request.url).searchParams));
    return Response.json({ range, canSeeProfit, ...summary });
  });
}
