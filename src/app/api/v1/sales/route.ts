import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createSale, listSales } from "@/modules/sales/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json(await listSales(user, query));
  });
}

// 201 — чек проведён; 200 — повтор с тем же clientUuid, возвращается уже созданный чек.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const { receipt, created, negativeStock } = await createSale(user, await readJson(request));
    return Response.json({ ...receipt, negativeStock }, { status: created ? 201 : 200 });
  });
}
