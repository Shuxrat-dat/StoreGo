import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as baseGet, POST as basePost } from "@/app/api/v1/catalog/base/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { prisma } from "@/lib/db";
import { getCurrentUser, hashToken } from "@/modules/auth/service";
import { getPosCatalog } from "@/modules/inventory/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const json = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function registerOwner(login: string) {
  const res = await registerRoute(
    new Request("http://localhost/api/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantName: `Org ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
    }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function cashier(tenantId: string) {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', 'Cashier', 'CASHIER'::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `cashier-${tenantId.slice(0, 6)}@example.com`],
  );
  const token = `token-cashier-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

const seed = (barcode: string, name: string, category = "", unit = "pcs", status = "APPROVED") =>
  db.query("INSERT INTO catalog_directory (barcode, name, category, unit_code, status, source, updated_at) VALUES ($1, $2, $3, $4, $5, 'ADMIN', now())", [barcode, name, category, unit, status]);

const info = (cookie?: string) => baseGet(json(cookie, "GET", "/api/v1/catalog/base"));
const load = (cookie?: string) => basePost(json(cookie, "POST", "/api/v1/catalog/base"));
const productsOf = async (tenantId: string) =>
  (await db.query("SELECT p.name, p.sale_price::text AS price, p.is_weighed, c.name AS category, u.code AS unit, b.code AS barcode FROM products p JOIN units u ON u.id = p.unit_id LEFT JOIN categories c ON c.id = p.category_id JOIN barcodes b ON b.product_id = p.id WHERE p.tenant_id = $1 ORDER BY b.code", [tenantId])).rows;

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
  await db.query("DELETE FROM catalog_directory");
});

describe("готовая база товаров: загрузка в магазин", () => {
  it("доступны только одобренные записи; товары создаются с ценой 0 и штрихкодом; категории и единицы подбираются, лишнего не создаётся", async () => {
    const owner = await registerOwner("alpha@example.com");
    await seed("1111111111111", "Молоко 1 л", "Молочка", "l");
    await seed("2222222222222", "Хлеб", "Выпечка", "pcs");
    await seed("3333333333333", "Яблоки", "", "kg");
    await seed("4444444444444", "Ожидает", "Молочка", "pcs", "PENDING");
    await seed("5555555555555", "Отклонён", "Молочка", "pcs", "REJECTED");
    await seed("6666666666666", "Странная единица", "Молочка", "box");
    // В магазине уже есть категория «МОЛОЧКА»: загрузка использует её, а не создаёт «Молочка» второй раз.
    await db.query("INSERT INTO categories (tenant_id, name, updated_at) VALUES ($1, 'МОЛОЧКА', now())", [owner.tenantId]);

    expect(await (await info(owner.cookie)).json()).toEqual({ available: 4 });
    const res = await load(owner.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 3, skippedExisting: 0, skippedUnit: 1, total: 4, truncated: false });

    expect(await productsOf(owner.tenantId)).toEqual([
      { name: "Молоко 1 л", price: "0.00", is_weighed: false, category: "МОЛОЧКА", unit: "l", barcode: "1111111111111" },
      { name: "Хлеб", price: "0.00", is_weighed: false, category: "Выпечка", unit: "pcs", barcode: "2222222222222" },
      { name: "Яблоки", price: "0.00", is_weighed: false, category: null, unit: "kg", barcode: "3333333333333" },
    ]);
    expect((await db.query("SELECT count(*)::int AS n FROM categories WHERE tenant_id = $1", [owner.tenantId])).rows[0].n).toBe(2);
  });

  it("повторная загрузка ничего не дублирует и добавляет только новое; существующий товар магазина не трогается", async () => {
    const owner = await registerOwner("alpha@example.com");
    await seed("1111111111111", "Из справочника");
    await seed("2222222222222", "Вторая");
    // Свой товар с тем же штрихкодом, своей ценой и названием.
    const { rows: unit } = await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [owner.tenantId]);
    const { rows: own } = await db.query("INSERT INTO products (tenant_id, name, unit_id, sale_price, updated_at) VALUES ($1, 'Моё название', $2, 12000, now()) RETURNING id", [owner.tenantId, unit[0].id]);
    await db.query("INSERT INTO barcodes (tenant_id, product_id, code) VALUES ($1, $2, '1111111111111')", [owner.tenantId, own[0].id]);

    expect(await (await load(owner.cookie)).json()).toMatchObject({ added: 1, skippedExisting: 1 });
    expect(await (await load(owner.cookie)).json()).toMatchObject({ added: 0, skippedExisting: 2 });
    await seed("3333333333333", "Новая");
    expect(await (await load(owner.cookie)).json()).toMatchObject({ added: 1, skippedExisting: 2 });

    const rows = await productsOf(owner.tenantId);
    expect(rows.map((r) => r.barcode)).toEqual(["1111111111111", "2222222222222", "3333333333333"]);
    expect(rows[0]).toMatchObject({ name: "Моё название", price: "12000.00" });
  });

  it("большая база идёт порциями (1200 записей); двойное нажатие: второй запрос получает отказ, дублей нет", async () => {
    const owner = await registerOwner("alpha@example.com");
    await db.query("INSERT INTO catalog_directory (barcode, name, category, unit_code, status, source, updated_at) SELECT 'B' || lpad(g::text, 6, '0'), 'Товар ' || g, 'Категория ' || (g % 7), 'pcs', 'APPROVED', 'IMPORT', now() FROM generate_series(1, 1200) g");
    const [a, b] = await Promise.all([load(owner.cookie), load(owner.cookie)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const failed = a.status === 409 ? a : b;
    expect((await failed.json()).error.details.reason).toBe("IMPORT_RUNNING");
    expect((await db.query("SELECT count(*)::int AS n FROM products WHERE tenant_id = $1", [owner.tenantId])).rows[0].n).toBe(1200);
    expect((await db.query("SELECT count(*)::int AS n FROM categories WHERE tenant_id = $1", [owner.tenantId])).rows[0].n).toBe(7);
  }, 60_000);

  it("права: кассир 403, без входа 401; магазины загружают свои копии независимо", async () => {
    const owner = await registerOwner("alpha@example.com");
    const other = await registerOwner("beta@example.com");
    await seed("1111111111111", "Общий товар");
    const cashierCookie = await cashier(owner.tenantId);
    expect((await load(cashierCookie)).status).toBe(403);
    expect((await info(cashierCookie)).status).toBe(403);
    expect((await load("")).status).toBe(401);
    expect(await (await load(owner.cookie)).json()).toMatchObject({ added: 1 });
    expect((await productsOf(other.tenantId)).length).toBe(0);
    expect(await (await load(other.cookie)).json()).toMatchObject({ added: 1 });
    expect((await productsOf(owner.tenantId)).length).toBe(1);
    expect((await productsOf(other.tenantId)).length).toBe(1);
  });

  it("таблица справочника закрыта для приложения: функции базы читаются только как функции", async () => {
    await seed("1111111111111", "Общий товар");
    await expect(prisma.$queryRawUnsafe("SELECT * FROM catalog_directory")).rejects.toThrow();
    expect(Number((await prisma.$queryRawUnsafe<{ count: bigint }[]>("SELECT catalog_base_count() AS count"))[0].count)).toBe(1);
  });
});

describe("товар без цены не продаётся", () => {
  async function shift(cookie: string) {
    const registerId = (await (await registersGet(json(cookie, "GET", "/api/v1/registers"))).json())[0].id;
    const res = await openPost(json(cookie, "POST", "/api/v1/shifts/open", { registerId, openingCash: "0" }));
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  }

  it("кассовый каталог не показывает товары без цены; продажа с таким товаром отклоняется (PRICE_NOT_SET); после указания цены всё работает", async () => {
    const owner = await registerOwner("alpha@example.com");
    await seed("1111111111111", "Без цены");
    await load(owner.cookie);
    const actor = await getCurrentUser(owner.cookie.split("=")[1]);
    expect((await getPosCatalog(actor)).products).toHaveLength(0);

    const { rows } = await db.query("SELECT id FROM products WHERE tenant_id = $1", [owner.tenantId]);
    const productId = rows[0].id as string;
    const shiftId = await shift(owner.cookie);
    const sellBody = { clientUuid: crypto.randomUUID(), shiftId, items: [{ productId, qty: "1", unitPrice: "0.00" }], payments: [{ method: "CASH", amount: "100.00" }] };

    const rejected = await salesPost(json(owner.cookie, "POST", "/api/v1/sales", sellBody));
    expect(rejected.status).toBe(422);
    expect((await rejected.json()).error.details).toMatchObject({ reason: "PRICE_NOT_SET", productId });

    // Владелец задаёт цену: товар появляется на кассе и продаётся.
    const patch = await productPatch(json(owner.cookie, "PATCH", `/api/v1/products/${productId}`, { salePrice: "100" }), { params: Promise.resolve({ id: productId }) });
    expect(patch.status).toBe(200);
    expect((await purchasesPost(json(owner.cookie, "POST", "/api/v1/purchases", { items: [{ productId, qty: "5", unitCost: "50" }] }))).status).toBe(201);
    expect((await getPosCatalog(actor)).products.map((p) => p.id)).toEqual([productId]);
    const ok = await salesPost(json(owner.cookie, "POST", "/api/v1/sales", { ...sellBody, clientUuid: crypto.randomUUID(), items: [{ productId, qty: "1", unitPrice: "100.00" }] }));
    expect(ok.status).toBe(201);
  });
});
