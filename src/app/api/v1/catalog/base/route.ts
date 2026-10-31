import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getBaseInfo, importBase } from "@/modules/catalog/base-import";

// Готовая база товаров (B4): GET -> { available } (сколько одобренных записей в общем справочнике); POST -> загрузка в каталог магазина:
// { added, skippedExisting, skippedUnit, total, truncated }. Товары создаются с ценой 0, цену владелец задаёт сам. Право catalog.edit.
export function GET(request: Request) {
  return handle(async () => Response.json(await getBaseInfo(await requireUser(request))));
}

export function POST(request: Request) {
  return handle(async () => Response.json(await importBase(await requireUser(request))));
}
