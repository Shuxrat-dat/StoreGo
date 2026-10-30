import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { updateBooster } from "@/modules/loyalty/boosters";

// PATCH: любые из { title, multiplier, startsOn, endsOn, productIds, isActive } — только владелец. Удаления нет: выключите ускоритель.
export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateBooster(user, (await params).id, await readJson(request)));
  });
}
