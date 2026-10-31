import { readAdminToken } from "@/lib/admin-session-cookie";
import { handle } from "@/lib/errors";
import { listCatalogCategories } from "@/modules/platform/catalog";

// Категории общего справочника с числом записей (быстрый ввод, B1c). Только администратор продукта.
export function GET(request: Request) {
  return handle(async () => Response.json(await listCatalogCategories(readAdminToken(request))));
}
