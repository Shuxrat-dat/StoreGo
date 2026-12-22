import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getSale } from "@/modules/sales/service";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getSale(user, (await params).id));
  });
}
