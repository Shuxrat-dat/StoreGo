import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { generateProductBarcode } from "@/modules/labels/service";

// Штрихкод для этикетки (E4): создать внутренний EAN-13 товару без штрихкода. Право catalog.edit.
// POST -> { productId, code, created } (201 — создан, 200 — у товара уже был штрихкод, он и возвращается).
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const result = await generateProductBarcode(await requireUser(request), (await params).id);
    return Response.json(result, { status: result.created ? 201 : 200 });
  });
}
