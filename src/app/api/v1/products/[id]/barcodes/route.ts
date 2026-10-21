import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { addBarcode } from "@/modules/catalog/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await addBarcode(user, (await params).id, await readJson(request)), { status: 201 });
  });
}
