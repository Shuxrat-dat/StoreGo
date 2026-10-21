import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createProduct, listProducts } from "@/modules/catalog/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json(await listProducts(user, query));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createProduct(user, await readJson(request)), { status: 201 });
  });
}
