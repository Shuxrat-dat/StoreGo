import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { getCustomer, updateCustomer } from "@/modules/customers/service";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => Response.json(await getCustomer(await requireUser(request), (await params).id)));
}

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateCustomer(user, (await params).id, await readJson(request)));
  });
}
