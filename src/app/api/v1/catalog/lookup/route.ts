import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { lookupDirectory } from "@/modules/catalog/directory";

// Общий справочник (B1): GET ?barcode= -> { found, item?, unitId, categoryId }. Владелец, администратор, кладовщик, кассир (D110).
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await lookupDirectory(user, new URL(request.url).searchParams.get("barcode")));
  });
}
