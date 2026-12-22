import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { updateLead } from "@/modules/platform/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    return Response.json(await updateLead(readAdminToken(request), (await params).id, await readJson(request)));
  });
}
