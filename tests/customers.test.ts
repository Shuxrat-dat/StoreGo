import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as customerGet, PATCH as customerPatch } from "@/app/api/v1/customers/[id]/route";
import { GET as customersGet, POST as customersPost } from "@/app/api/v1/customers/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/modules/customers/schema";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

type Handler = (r: Request) => Promise<Response>;
const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) => h(req(method, path, cookie, body));

async function registerOwner(login: string, plan = "BUSINESS") {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  await db.query("UPDATE tenants SET plan = $2 WHERE id = $1", [user.tenantId, plan]);
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

async function product(cookie: string, name: string, salePrice: string) {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === "pcs").id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, { name, unitId, salePrice });
  expect(res.status).toBe(201);
  const id = (await res.json()).id as string;
  expect((await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId: id, qty: "100", unitCost: "1000" }] })).status).toBe(201);
  return id;
}

async function openShift(cookie: string) {
  const reg = (await (await call(registersGet, "GET", "/api/v1/registers", cookie)).json())[0].id;
  const res = await call(openPost, "POST", "/api/v1/shifts/open", cookie, { registerId: reg, openingCash: "0" });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

const sell = (cookie: string, shiftId: string, lines: { productId: string; qty: string; price: string }[], customerId?: string | null) => {
  const total = lines.reduce((s, l) => s + Number(l.qty) * Number(l.price), 0);
  return call(salesPost, "POST", "/api/v1/sales", cookie, {
    clientUuid: randomUUID(),
    shiftId,
    ...(customerId !== undefined ? { customerId } : {}),
    items: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.price })),
    payments: [{ method: "CASH", amount: String(total) }],
  });
};

const create = (cookie: string, body: Record<string, unknown>) => call(customersPost, "POST", "/api/v1/customers", cookie, body);
const list = (cookie: string, query = "") => call(customersGet, "GET", `/api/v1/customers${query}`, cookie);
const card = (cookie: string, id: string) => customerGet(req("GET", `/api/v1/customers/${id}`, cookie), { params: Promise.resolve({ id }) });
const patch = (cookie: string, id: string, body: Record<string, unknown>) => customerPatch(req("PATCH", `/api/v1/customers/${id}`, cookie, body), { params: Promise.resolve({ id }) });

let owner: { cookie: string; tenantId: string };

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});
beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  owner = await registerOwner("owner@example.com");
});
afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

describe("телефон клиента", () => {
  it("приводится к +998XXXXXXXXX: с кодом, без кода, с пробелами и скобками", () => {
    expect(normalizePhone("+998 90 123-45-67")).toBe("+998901234567");
    expect(normalizePhone("998901234567")).toBe("+998901234567");
    expect(normalizePhone("(90) 123 45 67")).toBe("+998901234567");
    for (const bad of ["", "12345", "+99890123456", "+7 900 123 45 67", "abc"]) expect(normalizePhone(bad)).toBeNull();
  });

  it("БД не принимает телефон другого формата", async () => {
    await expect(db.query("INSERT INTO customers (tenant_id, name, phone, updated_at) VALUES ($1, 'X', '12345', now())", [owner.tenantId])).rejects.toThrow(/customers_phone_check/);
  });
});

describe("тариф", () => {
  it("на START клиентская база закрыта: список, создание, чек с клиентом — 403 PLAN_FEATURE", async () => {
    const start = await registerOwner("start@example.com", "START");
    for (const res of [await list(start.cookie), await create(start.cookie, { name: "Ali", phone: "901234567" })]) {
      expect(res.status).toBe(403);
      expect((await res.json()).error.details).toMatchObject({ reason: "PLAN_FEATURE", requiredPlan: "BUSINESS" });
    }
    const p = await product(start.cookie, "Non", "5000");
    const shiftId = await openShift(start.cookie);
    const { rows } = await db.query("INSERT INTO customers (tenant_id, name, phone, updated_at) VALUES ($1, 'Ali', '+998901234567', now()) RETURNING id", [start.tenantId]);
    const res = await sell(start.cookie, shiftId, [{ productId: p, qty: "1", price: "5000" }], rows[0].id);
    expect(res.status).toBe(403);
    // Без клиента продажа на START проходит как раньше.
    expect((await sell(start.cookie, shiftId, [{ productId: p, qty: "1", price: "5000" }])).status).toBe(201);
  });
});

describe("создание, поиск, правка", () => {
  it("создаёт клиента, телефон нормализуется; тот же телефон — 409 с найденным клиентом", async () => {
    const res = await create(owner.cookie, { name: "  Ali  ", phone: "90 123 45 67" });
    expect(res.status).toBe(201);
    const ali = await res.json();
    expect(ali).toMatchObject({ name: "Ali", phone: "+998901234567" });
    const dup = await create(owner.cookie, { name: "Другой", phone: "+998901234567" });
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.details).toMatchObject({ reason: "PHONE_TAKEN", customer: { id: ali.id, name: "Ali" } });
    expect((await create(owner.cookie, { name: "", phone: "901234567" })).status).toBe(422);
    expect((await create(owner.cookie, { name: "Bad", phone: "123" })).status).toBe(422);
  });

  it("поиск по цифрам телефона и по имени без учёта регистра; список с пагинацией", async () => {
    await create(owner.cookie, { name: "Ali Valiyev", phone: "901111111" });
    await create(owner.cookie, { name: "Vali", phone: "902222222" });
    await create(owner.cookie, { name: "Sardor", phone: "903333333" });
    const byName = await (await list(owner.cookie, "?q=VALI")).json();
    expect(byName.items.map((c: { name: string }) => c.name).sort()).toEqual(["Ali Valiyev", "Vali"]);
    const byPhone = await (await list(owner.cookie, "?q=" + encodeURIComponent("+998 90 222"))).json();
    expect(byPhone.items.map((c: { name: string }) => c.name)).toEqual(["Vali"]);
    const page = await (await list(owner.cookie, "?limit=2&page=2")).json();
    expect(page).toMatchObject({ total: 3, page: 2, limit: 2 });
    expect(page.items).toHaveLength(1);
  });

  it("правка имени и телефона; чужой телефон — 409; несуществующий id — 404", async () => {
    const a = await (await create(owner.cookie, { name: "A", phone: "901111111" })).json();
    await create(owner.cookie, { name: "B", phone: "902222222" });
    expect(await (await patch(owner.cookie, a.id, { name: "A2", phone: "+998909999999" })).json()).toMatchObject({ name: "A2", phone: "+998909999999" });
    expect((await patch(owner.cookie, a.id, { phone: "902222222" })).status).toBe(409);
    expect((await patch(owner.cookie, a.id, {})).status).toBe(422);
    expect((await patch(owner.cookie, randomUUID(), { name: "X" })).status).toBe(404);
  });
});

describe("роли и изоляция магазинов", () => {
  it("кассир ищет и создаёт клиента, но не видит список и карточку; кладовщику закрыто всё", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const storekeeper = await staff(owner.tenantId, "STOREKEEPER");
    const made = await create(cashier, { name: "Ali", phone: "901234567" });
    expect(made.status).toBe(201);
    const id = (await made.json()).id as string;
    const found = await (await list(cashier, "?view=pos&q=ali")).json();
    expect(found.items).toEqual([{ id, name: "Ali", phone: "+998901234567", coins: 0, debt: "0.00" }]);
    expect((await list(cashier)).status).toBe(403);
    expect((await card(cashier, id)).status).toBe(403);
    expect((await patch(cashier, id, { name: "Hack" })).status).toBe(403);
    for (const res of [await list(storekeeper, "?view=pos"), await create(storekeeper, { name: "X", phone: "901234568" }), await card(storekeeper, id)]) {
      expect(res.status).toBe(403);
    }
    const admin = await staff(owner.tenantId, "ADMIN");
    expect((await list(admin)).status).toBe(200);
    expect((await list("")).status).toBe(401);
  });

  it("другой магазин не видит и не меняет клиента; тот же телефон в другом магазине разрешён", async () => {
    const other = await registerOwner("other@example.com");
    const mine = await (await create(owner.cookie, { name: "Ali", phone: "901234567" })).json();
    expect((await card(other.cookie, mine.id)).status).toBe(404);
    expect((await patch(other.cookie, mine.id, { name: "Hack" })).status).toBe(404);
    expect((await (await list(other.cookie)).json()).total).toBe(0);
    expect((await create(other.cookie, { name: "Ali (other)", phone: "901234567" })).status).toBe(201);
  });
});

describe("клиент в чеке, история и итоги", () => {
  it("чек привязывается к клиенту; итоги, любимые товары и история; возврат уменьшает сумму", async () => {
    const ali = await (await create(owner.cookie, { name: "Ali", phone: "901234567" })).json();
    const bread = await product(owner.cookie, "Non", "5000");
    const milk = await product(owner.cookie, "Sut", "15000");
    const shiftId = await openShift(owner.cookie);
    const s1 = await sell(owner.cookie, shiftId, [{ productId: bread, qty: "2", price: "5000" }, { productId: milk, qty: "1", price: "15000" }], ali.id);
    expect(s1.status).toBe(201);
    expect((await sell(owner.cookie, shiftId, [{ productId: bread, qty: "1", price: "5000" }], ali.id)).status).toBe(201);
    // Чек без клиента и с null в итоги не входят.
    expect((await sell(owner.cookie, shiftId, [{ productId: bread, qty: "5", price: "5000" }])).status).toBe(201);
    expect((await sell(owner.cookie, shiftId, [{ productId: bread, qty: "1", price: "5000" }], null)).status).toBe(201);

    const first = await card(owner.cookie, ali.id);
    expect(first.status).toBe(200);
    const c = await first.json();
    expect(c).toMatchObject({ name: "Ali", salesCount: 2, spent: "30000.00" });
    expect(c.sales).toHaveLength(2);
    // Хлеб — в двух чеках, молоко — в одном.
    expect(c.favorites.map((f: { name: string; salesCount: number }) => [f.name, f.salesCount])).toEqual([["Non", 2], ["Sut", 1]]);
    expect(c.favorites[0]).toMatchObject({ qty: "3.000", unitCode: "pcs" });

    // Возврат одной булки из первого чека уменьшает сумму покупок клиента.
    const saleId = (await s1.json()).id as string;
    const items = (await (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, owner.cookie), { params: Promise.resolve({ id: saleId }) })).json()).items;
    const breadItem = items.find((i: { productId: string }) => i.productId === bread).saleItemId as string;
    const ref = await refundsPost(
      req("POST", `/api/v1/sales/${saleId}/refunds`, owner.cookie, { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId: breadItem, qty: "1" }], payments: [{ method: "CASH", amount: "5000" }] }),
      { params: Promise.resolve({ id: saleId }) },
    );
    expect(ref.status).toBe(201);
    const after = await (await card(owner.cookie, ali.id)).json();
    expect(after.spent).toBe("25000.00");
    expect(after.sales.find((s: { id: string }) => s.id === saleId).refunded).toBe("5000.00");
    const row = (await (await list(owner.cookie)).json()).items[0];
    expect(row).toMatchObject({ salesCount: 2, spent: "25000.00" });
  });

  it("клиент другого магазина в чеке — 404, чек не создаётся; повтор с тем же clientUuid не дублирует", async () => {
    const other = await registerOwner("other@example.com");
    const foreign = await (await create(other.cookie, { name: "Чужой", phone: "909999999" })).json();
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const res = await sell(owner.cookie, shiftId, [{ productId: p, qty: "1", price: "5000" }], foreign.id);
    expect(res.status).toBe(404);
    expect((await db.query("SELECT count(*)::int AS n FROM sales WHERE tenant_id = $1", [owner.tenantId])).rows[0].n).toBe(0);

    const mine = await (await create(owner.cookie, { name: "Ali", phone: "901234567" })).json();
    const clientUuid = randomUUID();
    const body = { clientUuid, shiftId, customerId: mine.id, items: [{ productId: p, qty: "1", unitPrice: "5000" }], payments: [{ method: "CASH", amount: "5000" }] };
    expect((await call(salesPost, "POST", "/api/v1/sales", owner.cookie, body)).status).toBe(201);
    expect((await call(salesPost, "POST", "/api/v1/sales", owner.cookie, body)).status).toBe(200);
    expect((await card(owner.cookie, mine.id).then((r) => r.json())).salesCount).toBe(1);
  });
});
