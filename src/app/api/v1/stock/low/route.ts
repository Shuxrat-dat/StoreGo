import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { listLowStock } from "@/modules/inventory/service";

// Товары, у которых остаток не больше минимального (для кладовщика, администратора, владельца).
export function GET(request: Request) {
  return handle(async () => Response.json(await listLowStock(await requireUser(request))));
}
