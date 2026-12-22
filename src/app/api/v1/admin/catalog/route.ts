import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { createCatalogItem, listCatalog } from "@/modules/platform/catalog";

// Общий справочник товаров, админка продукта (B1): список с поиском и фильтром по статусу; создание записи.
export function GET(request: Request) {
  return handle(async () => Response.json(await listCatalog(readAdminToken(request), Object.fromEntries(new URL(request.url).searchParams))));
}

export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    return Response.json(await createCatalogItem(readAdminToken(request), await readJson(request)), { status: 201 });
  });
}
