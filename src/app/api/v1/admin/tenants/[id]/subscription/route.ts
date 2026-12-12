import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { setTenantSubscriptionStatus } from "@/modules/platform/tenants";

// Смена статуса подписки администратором: PATCH { status: "ACTIVE" | "SUSPENDED" | "CANCELLED" }
export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    const body = await readJson(request);
    const result = await setTenantSubscriptionStatus(readAdminToken(request), (await params).id, body);
    return Response.json(result);
  });
}
