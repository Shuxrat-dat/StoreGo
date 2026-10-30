import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createBooster, listBoosters } from "@/modules/loyalty/boosters";

// GET: касса (customers.use) — ускорители, действующие сегодня; ?all=1 — все с состоянием (владелец и администратор).
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const all = new URL(request.url).searchParams.get("all") === "1";
    return Response.json(await listBoosters(user, { all }));
  });
}

// POST: создать ускоритель — только владелец.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createBooster(user, await readJson(request)), { status: 201 });
  });
}
