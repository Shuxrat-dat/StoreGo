import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { recordTenantPayment } from "@/modules/platform/tenants";

// Запись оплаты подписки администратором: POST { amount, method, months, note }
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    const body = await readJson(request);
    const result = await recordTenantPayment(readAdminToken(request), (await params).id, body);
    return Response.json(result);
  });
}
