import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createPurchase, listPurchases } from "@/modules/purchasing/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listPurchases(user));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createPurchase(user, await readJson(request)), { status: 201 });
  });
}
