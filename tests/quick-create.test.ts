import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as quickPost } from "@/app/api/v1/products/quick/route";
import { isEan13 } from "@/lib/barcode-svg";
import { prisma } from "@/lib/db";
import { getCurrentUser, hashToken } from "@/modules/auth/service";
import { getPosCatalog } from "@/modules/inventory/service";
import { quickProductError, quickProductPayload, validateQuickProduct } from "@/components/kassa/quick-product";
import { getTestUrls } from "./test-env.cjs";

// Быстрое заведение товара на кассе: название + цена, права кассира, внутренний штрихкод, товар без цены.

const json = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("окно «Добавить товар» на кассе: без базы", () => {
  test("название и цена обязательны, цена больше нуля", () => {
    expect(validateQuickProduct("Лак красный", "18000")).toEqual({});
    expect(validateQuickProduct("  ", "18000").name).toBe("pos.quick.err.name");
    expect(validateQuickProduct("Лак", "").price).toBe("pos.quick.err.price");
    expect(validateQuickProduct("Лак", "0").price).toBe("pos.quick.err.price");
    expect(validateQuickProduct("Лак", "10.555").price).toBe("pos.quick.err.price");
  });

  test("тело запроса: штрихкод только если он есть, название обрезано, запятая в цене", () => {
    expect(quickProductPayload("4601234567893", " Лак ", "18 000,5")).toEqual({ name: "Лак", salePrice: "18000.5", barcode: "4601234567893" });
    expect(quickProductPayload(null, "Лак", "500")).toEqual({ name: "Лак", salePrice: "500" });
  });

  test("ошибки сервера -> понятные тексты", () => {
    expect(quickProductError(409, "CONFLICT")).toBe("pos.quick.err.taken");
    expect(quickProductError(403, "FORBIDDEN")).toBe("pos.quick.err.forbidden");
    expect(quickProductError(500, undefined)).toBe("pos.quick.err.generic");
  });
});

describe("быстрое заведение товара: с базой", () => {
  const { ownerUrl, dbName } = getTestUrls();
  let db: Client;
  let owner: { cookie: string; tenantId: string };
  let cashier: string;

  async function registerOwner(login: string) {
    const res = await registerRoute(
      new Request("http://localhost/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
      }),
    );
    expect(res.status).toBe(201);
    const { user } = await res.json();
    return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
  }

  async function makeStaff(tenantId: string, role: "CASHIER" | "STOREKEEPER") {
    const { rows } = await db.query(
      `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
       VALUES ($1, $2, 'x', 'Staff', $3::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
      [tenantId, `${role}-${tenantId.slice(0, 6)}@example.com`, role],
    );
    const token = `token-${role}-${tenantId}`;
    await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
    return `session=${token}`;
  }

  const quick = (cookie: string | undefined, body: unknown) => quickPost(json(cookie, "POST", "/api/v1/products/quick", body));
  const productCount = async () => (await db.query("SELECT count(*)::int AS n FROM products WHERE tenant_id = $1", [owner.tenantId])).rows[0].n as number;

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
    owner = await registerOwner("owner@example.com");
    cashier = await makeStaff(owner.tenantId, "CASHIER");
  });

  test("кассир заводит товар со штрихкодом: штука, цена, товар сразу в каталоге кассы", async () => {
    const res = await quick(cashier, { name: "Лак Essie 04", salePrice: "45000", barcode: "4601234567893" });
    expect(res.status).toBe(201);
    const p = await res.json();
    expect(p).toMatchObject({ name: "Лак Essie 04", salePrice: "45000.00", unitCode: "pcs", barcodes: ["4601234567893"], packages: [] });
    const user = (await getCurrentUser(cashier.replace("session=", "")))!;
    expect((await getPosCatalog(user)).products.map((x) => x.id)).toContain(p.id);
  });

  test("без штрихкода создаётся внутренний EAN-13", async () => {
    const p = await (await quick(cashier, { name: "Резинка для волос", salePrice: "3000" })).json();
    expect(p.barcodes).toHaveLength(1);
    expect(isEan13(p.barcodes[0])).toBe(true);
  });

  test("штрихкод товара с ценой занят: 409, второй товар не создаётся", async () => {
    expect((await quick(cashier, { name: "Лак 1", salePrice: "1000", barcode: "BC-1111" })).status).toBe(201);
    expect((await quick(cashier, { name: "Лак 2", salePrice: "2000", barcode: "BC-1111" })).status).toBe(409);
    expect(await productCount()).toBe(1);
  });

  test("штрихкод товара без цены: тому же товару задаётся цена и название", async () => {
    const unit = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [owner.tenantId])).rows[0].id as string;
    const created = await productsPost(json(owner.cookie, "POST", "/api/v1/products", { name: "Помада", unitId: unit, salePrice: "0", barcodes: ["BC-2222"] }));
    const { id } = await created.json();
    const res = await quick(cashier, { name: "Помада Maybelline 12", salePrice: "52000", barcode: "BC-2222" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ id, name: "Помада Maybelline 12", salePrice: "52000.00" });
    expect(await productCount()).toBe(1);
  });

  test("пустое название и нулевая цена отклоняются", async () => {
    expect([400, 422]).toContain((await quick(cashier, { name: " ", salePrice: "100" })).status);
    expect([400, 422]).toContain((await quick(cashier, { name: "Лак", salePrice: "0" })).status);
    expect(await productCount()).toBe(0);
  });

  test("без входа — 401, кладовщику — 403", async () => {
    expect((await quick(undefined, { name: "Лак", salePrice: "100" })).status).toBe(401);
    const storekeeper = await makeStaff(owner.tenantId, "STOREKEEPER");
    expect((await quick(storekeeper, { name: "Лак", salePrice: "100" })).status).toBe(403);
  });
});
