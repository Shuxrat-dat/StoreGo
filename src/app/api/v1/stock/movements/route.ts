import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listMovements } from "@/modules/inventory/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json(await listMovements(user, query));
  });
}
