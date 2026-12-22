import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { openShift } from "@/modules/shifts/service";

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await openShift(user, await readJson(request)), { status: 201 });
  });
}
