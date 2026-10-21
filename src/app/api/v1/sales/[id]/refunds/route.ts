import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createRefund, listRefunds } from "@/modules/sales/refund-service";

// 201 — возврат проведён; 200 — повтор с тем же clientUuid, возвращается уже созданный документ.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const { refund, created } = await createRefund(user, (await params).id, await readJson(request));
    return Response.json(refund, { status: created ? 201 : 200 });
  });
}

// Возвраты по чеку и остаток к возврату по каждой позиции.
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listRefunds(user, (await params).id));
  });
}
