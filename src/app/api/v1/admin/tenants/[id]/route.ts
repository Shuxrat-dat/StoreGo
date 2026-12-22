import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { setTenantPlan } from "@/modules/platform/tenants";

// Смена тарифа организации (T7c): PATCH { plan: START | BUSINESS | PRO } -> { id, name, plan, previousPlan }. Пишется в журнал.
export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    return Response.json(await setTenantPlan(readAdminToken(request), (await params).id, await readJson(request)));
  });
}
