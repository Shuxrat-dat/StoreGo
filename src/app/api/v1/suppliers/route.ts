import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createSupplier, getSuppliers } from "@/modules/purchasing/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getSuppliers(user));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createSupplier(user, await readJson(request)), { status: 201 });
  });
}
