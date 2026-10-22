import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createStaff, listStaff } from "@/modules/staff/service";

export function GET(request: Request) {
  return handle(async () => Response.json(await listStaff(await requireUser(request))));
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createStaff(user, await readJson(request)), { status: 201 });
  });
}
