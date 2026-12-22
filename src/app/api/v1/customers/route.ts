import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createCustomer, listCustomers, searchCustomers } from "@/modules/customers/service";

// GET ?q=&page=&limit= : кабинет (customers.edit) получает список с итогами, касса (customers.use) — короткий поиск.
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const view = new URL(request.url).searchParams.get("view");
    return Response.json(view === "pos" ? await searchCustomers(user, params) : await listCustomers(user, params));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await createCustomer(user, await readJson(request)), { status: 201 });
  });
}
