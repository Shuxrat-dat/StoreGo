import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { deactivateStaff, updateStaff } from "@/modules/staff/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateStaff(user, (await params).id, await readJson(request)));
  });
}

// Деактивация: сотрудник не входит, его сессии закрываются, история остаётся.
export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await deactivateStaff(user, (await params).id));
  });
}
