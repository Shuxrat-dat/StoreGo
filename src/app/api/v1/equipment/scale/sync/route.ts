import { handle } from "@/lib/errors";
import { authorizeScaleSync, getScaleSyncExport } from "@/modules/equipment/scale-sync";

// Весовые товары для программы scale-sync по токену только на чтение (D104). Cookie не используется.
export function GET(request: Request) {
  return handle(async () => {
    const auth = authorizeScaleSync(request.headers.get("authorization"));
    return Response.json(await getScaleSyncExport(auth), { headers: { "cache-control": "no-store" } });
  });
}
