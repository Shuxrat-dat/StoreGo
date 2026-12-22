import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getDocument } from "@/modules/stock-ai/service";

export function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getDocument(user, (await ctx.params).id));
  });
}
