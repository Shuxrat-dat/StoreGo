import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { recalculateStock } from "@/modules/inventory/service";

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await recalculateStock(user));
  });
}
