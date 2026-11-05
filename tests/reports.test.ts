import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as dailyGet } from "@/app/api/v1/reports/daily/route";
import { GET as productsGet } from "@/app/api/v1/reports/products/route";
import { GET as settingsGet, PUT as settingsPut } from "@/app/api/v1/reports/profit-settings/route";
import { GET as summaryGet } from "@/app/api/v1/reports/summary/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

type Handler = (r: Request) => Promise<Response>;
type Pay = { method: string; amount: string };

function req(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) => h(req(method, path, cookie, body));
const get = async (h: Handler, path: string, cookie?: string) => {
  const res = await call(h, "GET", path, cookie);
  return { status: res.status, body: await res.json() };
};

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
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
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

async function product(cookie: string, name: string, salePrice: string) {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === "pcs").id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, { name, unitId, salePrice });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

async function receive(cookie: string, productId: string, qty: string, unitCost: string) {
  expect((await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId, qty, unitCost }] })).status).toBe(201);
}

async function sell(cookie: string, shiftId: string, lines: { productId: string; qty: string; unitPrice: string }[], total: string) {
  const payments: Pay[] = [{ method: "CASH", amount: total }];
  const res = await call(salesPost, "POST", "/api/v1/sales", cookie, { clientUuid: randomUUID(), shiftId, items: lines, payments });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());

let owner: Awaited<ReturnType<typeof registerOwner>>;
let shiftId: string;

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});
beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  owner = await registerOwner("owner@example.com");
  const registerId = (await (await call(registersGet, "GET", "/api/v1/registers", owner.cookie)).json())[0].id;
  const open = await call(openPost, "POST", "/api/v1/shifts/open", owner.cookie, { registerId, openingCash: "0" });
  expect(open.status).toBe(201);
  shiftId = (await open.json()).id as string;
});
afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

// Ручной расчёт. A: цена 5000, приход 10 по 3000. B: цена 2000, приход 10 по 1000.
// Чек 1: A×2 (10000, себестоимость 6000) + B×3 (6000, себестоимость 3000).
// Приход A: 8 по 4000 при остатке 8 по 3000 -> средняя 3500. Чек 2: A×1 (5000, себестоимость 3500).
// Возврат 1 шт. A из чека 1 (5000, себестоимость 3000).
// Итог: выручка 21000 - 5000 = 16000; себестоимость 12500 - 3000 = 9500; прибыль 6500.
// По товарам: A: 2 шт., 10000 / 6500 / 3500; B: 3 шт., 6000 / 3000 / 3000.
async function scenario() {
  const a = await product(owner.cookie, "A", "5000");
  const b = await product(owner.cookie, "B", "2000");
  await receive(owner.cookie, a, "10", "3000");
  await receive(owner.cookie, b, "10", "1000");
  const sale1 = await sell(owner.cookie, shiftId, [{ productId: a, qty: "2", unitPrice: "5000" }, { productId: b, qty: "3", unitPrice: "2000" }], "16000");
  await receive(owner.cookie, a, "8", "4000");
  await sell(owner.cookie, shiftId, [{ productId: a, qty: "1", unitPrice: "5000" }], "5000");
  const items = (await (await refundsGet(req("GET", `/api/v1/sales/${sale1}/refunds`, owner.cookie), { params: Promise.resolve({ id: sale1 }) })).json()).items as { productId: string; saleItemId: string }[];
  const refund = await refundsPost(
    req("POST", `/api/v1/sales/${sale1}/refunds`, owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      reason: "Brak",
      items: [{ saleItemId: items.find((i) => i.productId === a)!.saleItemId, qty: "1" }],
      payments: [{ method: "CASH", amount: "5000" }],
    }),
    { params: Promise.resolve({ id: sale1 }) },
  );
  expect(refund.status).toBe(201);
  return { a, b, sale1 };
}

describe("отчёт о прибыли: цифры совпадают с ручным расчётом", () => {
  it("итоги: выручка минус возврат, себестоимость из чека (а не текущая средняя), прибыль", async () => {
    await scenario();
    const { status, body } = await get(summaryGet, "/api/v1/reports/summary", owner.cookie);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      canSeeProfit: true,
      revenue: "16000.00",
      cost: "9500.00",
      profit: "6500.00",
      salesCount: 2,
      refundsCount: 1,
      refundsTotal: "5000.00",
      unknownCostLines: 0,
    });
    expect(body.range).toMatchObject({ to: today(), days: 7 });
  });

  it("по дням: один день с продажами, пустые дни не выводятся", async () => {
    await scenario();
    const { body } = await get(dailyGet, "/api/v1/reports/daily", owner.cookie);
    expect(body.items).toEqual([{ day: today(), salesCount: 2, revenue: "16000.00", cost: "9500.00", profit: "6500.00" }]);
    const empty = await get(dailyGet, "/api/v1/reports/daily?from=2020-01-01&to=2020-01-31", owner.cookie);
    expect(empty.body.items).toEqual([]);
  });

  it("по товарам: количество, выручка, себестоимость и прибыль с учётом возврата; сортировка", async () => {
    await scenario();
    const byRevenue = (await get(productsGet, "/api/v1/reports/products", owner.cookie)).body;
    expect(byRevenue.items).toEqual([
      { productId: expect.any(String), name: "A", unitCode: "pcs", qty: "2.000", revenue: "10000.00", cost: "6500.00", profit: "3500.00", costUnknown: false },
      { productId: expect.any(String), name: "B", unitCode: "pcs", qty: "3.000", revenue: "6000.00", cost: "3000.00", profit: "3000.00", costUnknown: false },
    ]);
    const byQty = (await get(productsGet, "/api/v1/reports/products?sort=qty", owner.cookie)).body;
    expect(byQty.items.map((i: { name: string }) => i.name)).toEqual(["B", "A"]);
    const byProfit = (await get(productsGet, "/api/v1/reports/products?sort=profit&limit=1", owner.cookie)).body;
    expect(byProfit.items.map((i: { name: string }) => i.name)).toEqual(["A"]);
    // Сумма по товарам равна итогам.
    const sum = (key: "revenue" | "cost" | "profit") => byRevenue.items.reduce((s: number, i: Record<string, string>) => s + Number(i[key]), 0);
    expect([sum("revenue"), sum("cost"), sum("profit")]).toEqual([16000, 9500, 6500]);
  });

  it("товар без себестоимости: прибыль считается, но помечается; полностью возвращённый товар не выводится", async () => {
    const c = await product(owner.cookie, "C", "1000");
    const sale = await sell(owner.cookie, shiftId, [{ productId: c, qty: "1", unitPrice: "1000" }], "1000");
    const summary = (await get(summaryGet, "/api/v1/reports/summary", owner.cookie)).body;
    expect(summary).toMatchObject({ revenue: "1000.00", cost: "0.00", profit: "1000.00", unknownCostLines: 1 });
    expect((await get(productsGet, "/api/v1/reports/products", owner.cookie)).body.items[0]).toMatchObject({ name: "C", costUnknown: true });

    const items = (await (await refundsGet(req("GET", `/api/v1/sales/${sale}/refunds`, owner.cookie), { params: Promise.resolve({ id: sale }) })).json()).items as { saleItemId: string }[];
    const refund = await refundsPost(
      req("POST", `/api/v1/sales/${sale}/refunds`, owner.cookie, {
        clientUuid: randomUUID(),
        shiftId,
        reason: "Brak",
        items: [{ saleItemId: items[0].saleItemId, qty: "1" }],
        payments: [{ method: "CASH", amount: "1000" }],
      }),
      { params: Promise.resolve({ id: sale }) },
    );
    expect(refund.status).toBe(201);
    expect((await get(productsGet, "/api/v1/reports/products", owner.cookie)).body.items).toEqual([]);
  });

  it("день считается по Ташкенту: чек в 00:30 по Ташкенту относится к новому дню, а не к дню по UTC", async () => {
    const c = await product(owner.cookie, "C", "1000");
    const sale = await sell(owner.cookie, shiftId, [{ productId: c, qty: "1", unitPrice: "1000" }], "1000");
    await db.query("UPDATE sales SET created_at = '2026-03-10T19:30:00Z' WHERE id = $1", [sale]); // 11 марта, 00:30 по Ташкенту
    const on11 = await get(dailyGet, "/api/v1/reports/daily?from=2026-03-11&to=2026-03-11", owner.cookie);
    expect(on11.body.items).toEqual([{ day: "2026-03-11", salesCount: 1, revenue: "1000.00", cost: "0.00", profit: "1000.00" }]);
    expect((await get(dailyGet, "/api/v1/reports/daily?from=2026-03-10&to=2026-03-10", owner.cookie)).body.items).toEqual([]);
  });

  it("изоляция: другая организация видит пустой отчёт", async () => {
    await scenario();
    const other = await registerOwner("beta@example.com");
    expect((await get(summaryGet, "/api/v1/reports/summary", other.cookie)).body).toMatchObject({ revenue: "0.00", salesCount: 0, profit: "0.00" });
    expect((await get(productsGet, "/api/v1/reports/products", other.cookie)).body.items).toEqual([]);
  });
});

describe("отчёт о прибыли: проверка периода", () => {
  it("неверные даты, начало позже конца и период длиннее 366 дней — 422", async () => {
    for (const q of ["from=bad", "from=2026-02-30&to=2026-03-01", "from=2026-03-10&to=2026-03-01", "from=2024-01-01&to=2026-03-01"]) {
      expect((await get(summaryGet, `/api/v1/reports/summary?${q}`, owner.cookie)).status).toBe(422);
    }
    expect((await get(summaryGet, "/api/v1/reports/summary?from=2026-01-01&to=2026-12-31", owner.cookie)).status).toBe(200);
    expect((await get(productsGet, "/api/v1/reports/products?sort=nope", owner.cookie)).status).toBe(422);
  });
});

describe("отчёт о прибыли: права", () => {
  it("кассир, кладовщик и без входа — нет доступа", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    for (const h of [summaryGet, dailyGet, productsGet]) {
      expect((await get(h, "/api/v1/reports/x", cashier.cookie)).status).toBe(403);
      expect((await get(h, "/api/v1/reports/x", keeper.cookie)).status).toBe(403);
      expect((await get(h, "/api/v1/reports/x")).status).toBe(401);
    }
  });

  it("администратор по умолчанию видит выручку, но не себестоимость и прибыль; владелец может открыть и закрыть", async () => {
    await scenario();
    const admin = await staff(owner.tenantId, "ADMIN");

    const hidden = (await get(summaryGet, "/api/v1/reports/summary", admin.cookie)).body;
    expect(hidden).toMatchObject({ canSeeProfit: false, revenue: "16000.00", salesCount: 2 });
    expect(hidden).not.toHaveProperty("cost");
    expect(hidden).not.toHaveProperty("profit");
    expect((await get(dailyGet, "/api/v1/reports/daily", admin.cookie)).body.items[0]).toEqual({ day: today(), salesCount: 2, revenue: "16000.00" });
    const products = (await get(productsGet, "/api/v1/reports/products?sort=profit", admin.cookie)).body;
    expect(products).toMatchObject({ canSeeProfit: false, sort: "revenue" });
    expect(products.items[0]).toEqual({ productId: expect.any(String), name: "A", unitCode: "pcs", qty: "2.000", revenue: "10000.00" });

    // Настройку читает и меняет только владелец.
    expect((await get(settingsGet, "/api/v1/reports/profit-settings", admin.cookie)).status).toBe(403);
    expect((await call(settingsPut, "PUT", "/api/v1/reports/profit-settings", admin.cookie, { adminProfitEnabled: true })).status).toBe(403);
    expect((await get(settingsGet, "/api/v1/reports/profit-settings", owner.cookie)).body).toEqual({ adminProfitEnabled: false });

    expect((await call(settingsPut, "PUT", "/api/v1/reports/profit-settings", owner.cookie, { adminProfitEnabled: true })).status).toBe(200);
    expect((await get(summaryGet, "/api/v1/reports/summary", admin.cookie)).body).toMatchObject({ canSeeProfit: true, cost: "9500.00", profit: "6500.00" });
    expect((await get(productsGet, "/api/v1/reports/products?sort=profit", admin.cookie)).body).toMatchObject({ canSeeProfit: true, sort: "profit" });

    expect((await call(settingsPut, "PUT", "/api/v1/reports/profit-settings", owner.cookie, { adminProfitEnabled: false })).status).toBe(200);
    expect((await get(summaryGet, "/api/v1/reports/summary", admin.cookie)).body).not.toHaveProperty("profit");
    expect((await call(settingsPut, "PUT", "/api/v1/reports/profit-settings", owner.cookie, { adminProfitEnabled: "yes" })).status).toBe(422);
  });

  it("настройка одной организации не открывает прибыль администратору другой", async () => {
    const other = await registerOwner("beta@example.com");
    const otherAdmin = await staff(other.tenantId, "ADMIN");
    expect((await call(settingsPut, "PUT", "/api/v1/reports/profit-settings", owner.cookie, { adminProfitEnabled: true })).status).toBe(200);
    expect((await get(summaryGet, "/api/v1/reports/summary", otherAdmin.cookie)).body.canSeeProfit).toBe(false);
  });
});
