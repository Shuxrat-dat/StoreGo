import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { retryDocument } from "@/modules/stock-ai/service";

export const maxDuration = 120;

// Повтор разбора документа с ошибкой без новой загрузки файла.
export function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await retryDocument(user, (await ctx.params).id));
  });
}
