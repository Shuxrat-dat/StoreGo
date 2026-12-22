import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createCategory, getCategories } from "@/modules/catalog/service";

export function GET(request: Request) {
  return handle(async () => Response.json({ items: await getCategories(await requireUser(request)) }));
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createCategory(user, await readJson(request)), { status: 201 });
  });
}
