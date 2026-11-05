import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getOverview } from "@/modules/reports/service";

// GET /api/v1/reports/daily?from=&to= — по дням, новые сверху; дни без продаж и возвратов не выводятся.
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const { range, canSeeProfit, days } = await getOverview(user, Object.fromEntries(new URL(request.url).searchParams));
    return Response.json({ range, canSeeProfit, items: days });
  });
}
