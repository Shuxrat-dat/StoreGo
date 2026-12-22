import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as categoriesPost } from "@/app/api/v1/categories/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { POST as cancelPost } from "@/app/api/v1/stocktakes/[id]/cancel/route";
import { PUT as itemsPut } from "@/app/api/v1/stocktakes/[id]/items/route";
import { DELETE as itemDelete } from "@/app/api/v1/stocktakes/[id]/items/[productId]/route";
import { POST as postPost } from "@/app/api/v1/stocktakes/[id]/post/route";
import { GET as stocktakeGet } from "@/app/api/v1/stocktakes/[id]/route";
import { GET as stocktakesGet, POST as stocktakesPost } from "@/app/api/v1/stocktakes/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { renderEvent } from "@/modules/notifications/events";
import { getTestUrls } from "./test-env.cjs";

// Ревизия (H2, D93).

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "CASHIER" | "STOREKEEPER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role === "STOREKEEPER" ? "Кладовщик" : role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

const create = (cookie: string, body: unknown = {}) => stocktakesPost(req("POST", "/api/v1/stocktakes", cookie, body));
const count = (cookie: string, id: string, productId: string, countedQty: string) =>
  itemsPut(req("PUT", `/api/v1/stocktakes/${id}/items`, cookie, { productId, countedQty }), params(id));
const post = (cookie: string, id: string) => postPost(req("POST", `/api/v1/stocktakes/${id}/post`, cookie), params(id));
const get = async (cookie: string, id: string) => (await stocktakeGet(req("GET", `/api/v1/stocktakes/${id}`, cookie), params(id))).json();
const balance = async (productId: string) =>
  ((await db.query("SELECT qty FROM stock_balances WHERE product_id = $1", [productId])).rows[0]?.qty ?? "0") as string;

let owner: Awaited<ReturnType<typeof registerOwner>>;
let pcs: string;
let juice: string;
let milk: string;
let dairy: string;

async function product(name: string, categoryId: string | null, qty: string, unitCost: string) {
  const id = (await (await productsPost(req("POST", "/api/v1/products", owner.cookie, { name, unitId: pcs, salePrice: "5000", categoryId }))).json()).id as string;
  expect((await purchasesPost(req("POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: id, qty, unitCost }] }))).status).toBe(201);
  return id;
}

beforeAll(async () => {
  expect(dbName.endsWith("_test")).toBe(true);
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});
afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  owner = await registerOwner("alpha@example.com");
  pcs = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [owner.tenantId])).rows[0].id;
  dairy = (await (await categoriesPost(req("POST", "/api/v1/categories", owner.cookie, { name: "Молочное" }))).json()).id;
  juice = await product("Сок", null, "10", "3000");
  milk = await product("Молоко", dairy, "20", "8000");
});

describe("ревизия", () => {
  it("кладовщик считает, продажа во время пересчёта не даёт ложной недостачи, владелец проводит", async () => {
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    const created = await create(keeper.cookie);
    expect(created.status).toBe(201);
    const { id, number } = await created.json();
    expect(number).toBe(1);

    // Посчитали 8 при учёте 10 (недостача 2), потом касса продала 3.
    expect(await (await count(keeper.cookie, id, juice, "8")).json()).toMatchObject({ bookQty: "10.000", countedQty: "8.000", diff: "-2.000" });
    const registerId = (await (await registersGet(req("GET", "/api/v1/registers", owner.cookie))).json())[0].id;
    const shiftId = (await (await openPost(req("POST", "/api/v1/shifts/open", owner.cookie, { registerId, openingCash: "0" }))).json()).id;
    const sale = await salesPost(
      req("POST", "/api/v1/sales", owner.cookie, { clientUuid: randomUUID(), shiftId, items: [{ productId: juice, qty: "3", unitPrice: "5000" }], payments: [{ method: "CASH", amount: "15000" }] }),
    );
    expect(sale.status).toBe(201);
    // Излишек молока: 21 при учёте 20.
    await count(keeper.cookie, id, milk, "21");

    const draft = await get(keeper.cookie, id);
    expect(draft).toMatchObject({ status: "DRAFT", notCounted: 0, shortageCost: "6000.00", surplusCost: "8000.00" });

    expect((await post(keeper.cookie, id)).status).toBe(403);
    const posted = await post(owner.cookie, id);
    expect(posted.status).toBe(200);
    expect(await posted.json()).toMatchObject({ status: "POSTED", lines: 2, shortageLines: 1, surplusLines: 1, shortageCost: "6000.00", surplusCost: "8000.00" });
    // 10 − 3 (продажа) − 2 (недостача) = 5; молоко 20 + 1 = 21.
    expect(await balance(juice)).toBe("5.000");
    expect(await balance(milk)).toBe("21.000");
    const moves = await db.query("SELECT product_id, qty, unit_cost FROM stock_movements WHERE type = 'ADJUST' AND ref_type = 'stocktake' ORDER BY qty");
    expect(moves.rows.map((m) => [m.product_id, m.qty, m.unit_cost])).toEqual([[juice, "-2.000", "3000.00"], [milk, "1.000", "8000.00"]]);
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'stocktake.post'");
    expect(log.rows[0].details).toMatchObject({ number: 1, shortageCost: "6000.00", surplusCost: "8000.00" });
  });

  it("одна открытая ревизия на магазин; проведённую нельзя менять ни через API, ни в базе", async () => {
    const { id } = await (await create(owner.cookie)).json();
    const second = await create(owner.cookie);
    expect(second.status).toBe(409);
    expect((await second.json()).error.details).toMatchObject({ reason: "STOCKTAKE_OPEN", stocktakeId: id });

    const empty = await post(owner.cookie, id);
    expect((await empty.json()).error.details.reason).toBe("STOCKTAKE_EMPTY");
    await count(owner.cookie, id, juice, "10");
    expect((await post(owner.cookie, id)).status).toBe(200);
    expect((await post(owner.cookie, id)).status).toBe(409);
    const late = await count(owner.cookie, id, juice, "1");
    expect((await late.json()).error.details.reason).toBe("STOCKTAKE_CLOSED");
    await expect(db.query("UPDATE stocktake_items SET counted_qty = 1 WHERE stocktake_id = $1", [id])).rejects.toThrow(/closed/);
    await expect(db.query("UPDATE stocktakes SET status = 'DRAFT', closed_at = NULL WHERE id = $1", [id])).rejects.toThrow(/closed/);
    // После проведения можно начать новую.
    expect((await create(owner.cookie)).status).toBe(201);
  });

  it("ревизия по категории принимает только её товары; дробное количество штучного товара — 422", async () => {
    const { id } = await (await create(owner.cookie, { categoryId: dairy })).json();
    const outside = await count(owner.cookie, id, juice, "5");
    expect((await outside.json()).error.details.reason).toBe("STOCKTAKE_SCOPE");
    expect((await count(owner.cookie, id, milk, "1.5")).status).toBe(422);
    expect((await count(owner.cookie, id, milk, "19")).status).toBe(200);
    const st = await get(owner.cookie, id);
    expect(st).toMatchObject({ category: { id: dairy, name: "Молочное" }, notCounted: 0 });
  });

  it("повторный подсчёт заменяет строку; строку можно убрать; отмена не меняет остатки", async () => {
    const { id } = await (await create(owner.cookie)).json();
    await count(owner.cookie, id, juice, "7");
    await count(owner.cookie, id, juice, "9");
    await count(owner.cookie, id, milk, "1");
    expect((await itemDelete(req("DELETE", `/api/v1/stocktakes/${id}/items/${milk}`, owner.cookie), { params: Promise.resolve({ id, productId: milk }) })).status).toBe(200);
    const st = await get(owner.cookie, id);
    expect(st.items.map((i: { productId: string; countedQty: string }) => [i.productId, i.countedQty])).toEqual([[juice, "9.000"]]);
    expect(st.notCounted).toBe(1);

    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await cancelPost(req("POST", `/api/v1/stocktakes/${id}/cancel`, keeper.cookie), params(id))).status).toBe(403);
    expect((await cancelPost(req("POST", `/api/v1/stocktakes/${id}/cancel`, owner.cookie), params(id))).status).toBe(200);
    expect(await balance(juice)).toBe("10.000");
    const list = await (await stocktakesGet(req("GET", "/api/v1/stocktakes", owner.cookie))).json();
    expect(list.items[0]).toMatchObject({ status: "CANCELLED", lines: 1 });
  });

  it("кассиру ревизия закрыта; чужой магазин ревизию не видит", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await create(cashier.cookie)).status).toBe(403);
    const { id } = await (await create(owner.cookie)).json();
    const other = await registerOwner("beta@example.com");
    expect((await stocktakeGet(req("GET", `/api/v1/stocktakes/${id}`, other.cookie), params(id))).status).toBe(404);
    expect((await count(other.cookie, id, juice, "1")).status).toBe(404);
  });

  it("кладовщик видит сумму разницы по себестоимости (у него есть право cost.view)", async () => {
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    const { id } = await (await create(keeper.cookie)).json();
    await count(keeper.cookie, id, juice, "9");
    expect((await get(keeper.cookie, id)).items[0]).toMatchObject({ diff: "-1.000", diffCost: "-3000.00" });
  });
});

describe("уведомление «итог ревизии»", () => {
  it("владельцу и администратору с суммами; кладовщику — нет", () => {
    const snapshot = {
      version: 1 as const,
      event: "stocktake" as const,
      number: 3,
      category: "Молочное",
      lines: 12,
      shortageLines: 2,
      surplusLines: 1,
      shortageCost: "6000.00",
      surplusCost: "8000.00",
      by: "Owner",
      storeName: "Store",
      at: new Date("2026-12-03T10:00:00Z").toISOString(),
    };
    const text = renderEvent({ snapshot, role: "OWNER", locale: "ru" })!;
    expect(text).toContain("Ревизия №3 проведена");
    expect(text).toContain("Категория: Молочное");
    expect(text).toMatch(/Недостача: 6\s000/);
    expect(renderEvent({ snapshot, role: "ADMIN", locale: "uz-Latn" })).toContain("Inventarizatsiya №3");
    expect(renderEvent({ snapshot, role: "STOREKEEPER", locale: "ru" })).toBeNull();
  });
});
