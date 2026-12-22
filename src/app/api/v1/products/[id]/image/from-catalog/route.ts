import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { copyDirectoryImage } from "@/modules/catalog/image-service";

// Взять фото из общего справочника для товара магазина: { catalogId }. Владелец и администратор.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const body = (await readJson(request)) as { catalogId?: unknown };
    return Response.json(await copyDirectoryImage(user, (await params).id, body?.catalogId));
  });
}
