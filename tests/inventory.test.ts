import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { GET as purchasesGet, POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as movementsGet } from "@/app/api/v1/stock/movements/route";
import { POST as recalcPost } from "@/app/api/v1/stock/recalc/route";
import { GET as stockGet } from "@/app/api/v1/stock/route";
import { GET as suppliersGet, POST as suppliersPost } from "@/app/api/v1/suppliers/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { nextAvgCost } from "@/modules/purchasing/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

type Handler = (r: Request) => Promise<Response>;

function req(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) =>
  h(req(method, path, cookie, body));

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, {
      tenantName: `T ${login}`,
      storeName: "Store",
      fullName: "Owner",
      login,
      password: "correct-horse-battery",
    }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query(
    "INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
    [rows[0].id, tenantId, hashToken(token)],
  );
  return `session=${token}`;
}

async function product(cookie: string, name: string, unitCode: "pcs" | "kg" = "pcs"): Promise<string> {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === unitCode).id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, {
    name,
    unitId,
    salePrice: "15000",
    isWeighed: unitCode === "kg",
  });
  expect(res.status).toBe(201);
  return (await res.json()).id;
}

const purchase = (cookie: string, body: unknown) => call(purchasesPost, "POST", "/api/v1/purchases", cookie, body);
const stock = async (cookie: string, query = "") =>
  (await (await call(stockGet, "GET", `/api/v1/stock${query}`, cookie)).json()).items as {
    productId: string;
    name: string;
    qty: string;
    avgCost?: string;
  }[];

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

describe("средневзвешенная себестоимость", () => {
  const D = (v: string) => new Prisma.Decimal(v);
  it("остаток 10 по 100 + приход 10 по 120 → 110", () => {
    expect(nextAvgCost(D("10"), D("100"), D("10"), D("120")).toFixed(2)).toBe("110.00");
  });
  it("при нулевом или отрицательном остатке — цена прихода", () => {
    expect(nextAvgCost(D("0"), D("100"), D("5"), D("130")).toFixed(2)).toBe("130.00");
    expect(nextAvgCost(D("-3"), D("100"), D("5"), D("130")).toFixed(2)).toBe("130.00");
  });
  it("округление до тийинов вверх от половины", () => {
    // (1×10 + 2×11) / 3 = 10.6666… → 10.67
    expect(nextAvgCost(D("1"), D("10"), D("2"), D("11")).toFixed(2)).toBe("10.67");
  });
});

describe("приход", () => {
  it("создаёт движения, остаток и среднюю себестоимость на цифрах из T8", async () => {
    const id = await product(owner.cookie, "Sut");
    expect((await purchase(owner.cookie, { items: [{ productId: id, qty: "10", unitCost: "100" }] })).status).toBe(201);
    const res = await purchase(owner.cookie, { items: [{ productId: id, qty: "10", unitCost: "120" }] });
    expect(res.status).toBe(201);
    const second = await res.json();
    expect(second.number).toBe(2);
    expect(second.total).toBe("1200.00");

    const row = (await stock(owner.cookie)).find((s) => s.productId === id)!;
    expect(row.qty).toBe("20.000");
    expect(row.avgCost).toBe("110.00");

    const moves = await (
      await call(movementsGet, "GET", `/api/v1/stock/movements?productId=${id}`, owner.cookie)
    ).json();
    expect(moves.items.map((m: { type: string; qty: string }) => [m.type, m.qty])).toEqual([
      ["PURCHASE", "10.000"],
      ["PURCHASE", "10.000"],
    ]);
  });

  it("весовой товар принимает дробное количество, штучный — нет", async () => {
    const kg = await product(owner.cookie, "Banan", "kg");
    const pcs = await product(owner.cookie, "Non");
    expect((await purchase(owner.cookie, { items: [{ productId: kg, qty: "1.5", unitCost: "12000" }] })).status).toBe(201);
    expect((await purchase(owner.cookie, { items: [{ productId: pcs, qty: "1.5", unitCost: "3000" }] })).status).toBe(422);
  });

  it("ошибка в одной позиции отменяет весь приход (атомарность)", async () => {
    const ok = await product(owner.cookie, "Olma", "kg");
    const pcs = await product(owner.cookie, "Non");
    const res = await purchase(owner.cookie, {
      items: [
        { productId: ok, qty: "5", unitCost: "10000" },
        { productId: pcs, qty: "0.5", unitCost: "3000" },
      ],
    });
    expect(res.status).toBe(422);
    expect((await stock(owner.cookie)).find((s) => s.productId === ok)!.qty).toBe("0.000");
    const { rows } = await db.query("SELECT count(*)::int AS n FROM purchases");
    expect(rows[0].n).toBe(0);
  });

  it("нулевое количество, пустой список и неверная цена — 422", async () => {
    const id = await product(owner.cookie, "Tuxum");
    expect((await purchase(owner.cookie, { items: [{ productId: id, qty: "0", unitCost: "1" }] })).status).toBe(422);
    expect((await purchase(owner.cookie, { items: [] })).status).toBe(422);
    expect((await purchase(owner.cookie, { items: [{ productId: id, qty: "1", unitCost: "-1" }] })).status).toBe(422);
  });

  it("с поставщиком; чужой поставщик и чужой товар — 404", async () => {
    const id = await product(owner.cookie, "Guruch", "kg");
    const sup = await (
      await call(suppliersPost, "POST", "/api/v1/suppliers", owner.cookie, { name: "Fresh Food", phone: "+998901234567" })
    ).json();
    expect(
      (await purchase(owner.cookie, { supplierId: sup.id, date: "2026-10-01", items: [{ productId: id, qty: "50", unitCost: "11000" }] }))
        .status,
    ).toBe(201);
    const list = await (await call(purchasesGet, "GET", "/api/v1/purchases", owner.cookie)).json();
    expect(list.items[0]).toMatchObject({ number: 1, date: "2026-10-01", supplierName: "Fresh Food", total: "550000.00" });

    const other = await registerOwner("other@example.com");
    const foreignProduct = await product(other.cookie, "Begona");
    expect((await purchase(owner.cookie, { items: [{ productId: foreignProduct, qty: "1", unitCost: "1" }] })).status).toBe(404);
    expect(
      (await purchase(other.cookie, { supplierId: sup.id, items: [{ productId: foreignProduct, qty: "1", unitCost: "1" }] })).status,
    ).toBe(404);
    const suppliersOfOther = await (await call(suppliersGet, "GET", "/api/v1/suppliers", other.cookie)).json();
    expect(suppliersOfOther.items).toEqual([]);
  });

  it("кассир не может делать приход — 403; кладовщик может", async () => {
    const id = await product(owner.cookie, "Kola");
    const cashier = await staff(owner.tenantId, "CASHIER");
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await purchase(cashier, { items: [{ productId: id, qty: "1", unitCost: "1" }] })).status).toBe(403);
    expect((await purchase(keeper, { items: [{ productId: id, qty: "1", unitCost: "1" }] })).status).toBe(201);
  });

  it("параллельные приходы: номера уникальны, остаток сходится", async () => {
    const id = await product(owner.cookie, "Piyoz", "kg");
    const results = await Promise.all(
      Array.from({ length: 8 }, () => purchase(owner.cookie, { items: [{ productId: id, qty: "2.5", unitCost: "8000" }] })),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = (await Promise.all(results.map((r) => r.json()))).map((p) => p.number).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await stock(owner.cookie)).find((s) => s.productId === id)!.qty).toBe("20.000");
  });
});

describe("остатки", () => {
  it("кассир видит остаток, но не видит закупочную цену", async () => {
    const id = await product(owner.cookie, "Non");
    await purchase(owner.cookie, { items: [{ productId: id, qty: "30", unitCost: "3000" }] });
    const cashier = await staff(owner.tenantId, "CASHIER");
    const row = (await stock(cashier)).find((s) => s.productId === id)!;
    expect(row.qty).toBe("30.000");
    expect(row).not.toHaveProperty("avgCost");
    expect((await call(movementsGet, "GET", `/api/v1/stock/movements?productId=${id}`, cashier)).status).toBe(403);
  });

  it("фильтр отрицательных остатков", async () => {
    const id = await product(owner.cookie, "Kartoshka", "kg");
    await purchase(owner.cookie, { items: [{ productId: id, qty: "1", unitCost: "9000" }] });
    expect(await stock(owner.cookie, "?negative=true")).toEqual([]);
  });

  it("пересчёт из журнала: остаток = сумма движений", async () => {
    const id = await product(owner.cookie, "Tuxum");
    await purchase(owner.cookie, { items: [{ productId: id, qty: "100", unitCost: "1000" }] });
    await purchase(owner.cookie, { items: [{ productId: id, qty: "20", unitCost: "1000" }] });
    // Портим кэш напрямую и проверяем, что пересчёт его чинит.
    await db.query("UPDATE stock_balances SET qty = 7 WHERE product_id = $1", [id]);
    const res = await call(recalcPost, "POST", "/api/v1/stock/recalc", owner.cookie);
    expect(await res.json()).toEqual({ fixed: 1 });
    const { rows } = await db.query(
      `SELECT b.qty::text AS balance, (SELECT sum(qty) FROM stock_movements m WHERE m.product_id = b.product_id)::text AS journal
       FROM stock_balances b WHERE b.product_id = $1`,
      [id],
    );
    expect(rows[0].balance).toBe(rows[0].journal);
    expect(rows[0].balance).toBe("120.000");
    // Повторный пересчёт ничего не меняет.
    expect(await (await call(recalcPost, "POST", "/api/v1/stock/recalc", owner.cookie)).json()).toEqual({ fixed: 0 });
  });
});
