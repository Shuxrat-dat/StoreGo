import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getProducts } from "@/modules/reports/service";

// GET /api/v1/reports/products?from=&to=&sort=revenue|profit|qty&limit= — по товарам.
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await getProducts(user, Object.fromEntries(new URL(request.url).searchParams)));
  });
}
