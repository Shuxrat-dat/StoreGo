import { readAdminToken } from "@/lib/admin-session-cookie";
import { handle } from "@/lib/errors";
import { listTenants } from "@/modules/platform/tenants";

// Магазины в админке продукта (T7c): список организаций с тарифом, поиск по названию, магазину и логину владельца.
export function GET(request: Request) {
  return handle(async () => Response.json(await listTenants(readAdminToken(request), Object.fromEntries(new URL(request.url).searchParams))));
}
