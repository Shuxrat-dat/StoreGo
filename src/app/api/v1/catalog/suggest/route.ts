import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { suggestDirectory } from "@/modules/catalog/directory";

// Предложение в общий справочник (B2): POST { productId, barcode } -> { result: CREATED | EXISTS | LIMIT }. Право catalog.edit.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await suggestDirectory(user, await readJson(request)));
  });
}
