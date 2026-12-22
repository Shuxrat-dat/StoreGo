import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as categoriesGet, POST as categoriesPost } from "@/app/api/v1/categories/route";
import { POST as barcodesPost } from "@/app/api/v1/products/[id]/barcodes/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { GET as productsGet, POST as productsPost } from "@/app/api/v1/products/route";
import { GET as unitsGet, POST as unitsPost } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { isQuantityAllowed } from "@/modules/catalog/schema";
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
const patch = (id: string, cookie: string | undefined, body: unknown) =>
  productPatch(req("PATCH", `/api/v1/products/${id}`, cookie, body), { params: Promise.resolve({ id }) });
const addBarcode = (id: string, cookie: string | undefined, body: unknown) =>
  barcodesPost(req("POST", `/api/v1/products/${id}/barcodes`, cookie, body), { params: Promise.resolve({ id }) });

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

// Сотрудник создаётся под владельцем БД (API пользователей появится позже) с готовой сессией.
async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query(
    "INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
    [rows[0].id, tenantId, hashToken(token)],
  );
  return `session=${token}`;
}

async function unitId(cookie: string, code: string): Promise<string> {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  return items.find((u: { code: string }) => u.code === code).id;
}

const createProduct = (cookie: string, body: Record<string, unknown>) =>
  call(productsPost, "POST", "/api/v1/products", cookie, body);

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

describe("единицы и категории", () => {
  it("при регистрации создаются шт, кг, л", async () => {
    const { items } = await (await call(unitsGet, "GET", "/api/v1/units", owner.cookie)).json();
    expect(items.map((u: { code: string; allowsFraction: boolean }) => [u.code, u.allowsFraction])).toEqual([
      ["kg", true],
      ["l", true],
      ["pcs", false],
    ]);
  });

  it("можно создать свою единицу; дубль кода — 409", async () => {
    const ok = await call(unitsPost, "POST", "/api/v1/units", owner.cookie, { code: "M", allowsFraction: true });
    expect(ok.status).toBe(201);
    expect((await ok.json()).code).toBe("m");
    const dup = await call(unitsPost, "POST", "/api/v1/units", owner.cookie, { code: "m" });
    expect(dup.status).toBe(409);
  });

  it("категории: создание, вложенность, неизвестный родитель — 422", async () => {
    const root = await (await call(categoriesPost, "POST", "/api/v1/categories", owner.cookie, { name: "Напитки" })).json();
    const child = await call(categoriesPost, "POST", "/api/v1/categories", owner.cookie, { name: "Соки", parentId: root.id });
    expect(child.status).toBe(201);
    const bad = await call(categoriesPost, "POST", "/api/v1/categories", owner.cookie, {
      name: "X",
      parentId: "00000000-0000-4000-8000-000000000000",
    });
    expect(bad.status).toBe(422);
    const list = await (await call(categoriesGet, "GET", "/api/v1/categories", owner.cookie)).json();
    expect(list.items).toHaveLength(2);
  });
});

describe("товары", () => {
  it("создание штучного товара со штрихкодами; цена строкой с 2 знаками", async () => {
    const res = await createProduct(owner.cookie, {
      name: "Молоко 1л",
      unitId: await unitId(owner.cookie, "pcs"),
      salePrice: "12500",
      barcodes: ["4780001112223", "ABC-1234"],
    });
    expect(res.status).toBe(201);
    const p = await res.json();
    expect(p).toMatchObject({ name: "Молоко 1л", salePrice: "12500.00", avgCost: "0.00", isWeighed: false, unitCode: "pcs" });
    expect(p.barcodes).toEqual(["4780001112223", "ABC-1234"]);
  });

  it("весовой товар: только с единицей, допускающей дробь", async () => {
    const bad = await createProduct(owner.cookie, {
      name: "Яблоки",
      unitId: await unitId(owner.cookie, "pcs"),
      isWeighed: true,
      salePrice: "15000",
    });
    expect(bad.status).toBe(422);
    const ok = await createProduct(owner.cookie, {
      name: "Яблоки",
      unitId: await unitId(owner.cookie, "kg"),
      isWeighed: true,
      salePrice: "15000.50",
    });
    expect(ok.status).toBe(201);
    expect((await ok.json()).salePrice).toBe("15000.50");
  });

  it("количество: дробное принимается только для кг/л, 3 знака после запятой", () => {
    expect(isQuantityAllowed(true, "0.350")).toBe(true);
    expect(isQuantityAllowed(true, "1.2345")).toBe(false);
    expect(isQuantityAllowed(false, "2")).toBe(true);
    expect(isQuantityAllowed(false, "2.000")).toBe(true);
    expect(isQuantityAllowed(false, "0.5")).toBe(false);
    expect(isQuantityAllowed(true, "-1")).toBe(false);
  });

  it("неверная цена — 422", async () => {
    const pcs = await unitId(owner.cookie, "pcs");
    for (const salePrice of ["12.345", "-1", "abc", ""]) {
      expect((await createProduct(owner.cookie, { name: "X", unitId: pcs, salePrice })).status).toBe(422);
    }
  });

  it("штрихкод уникален внутри магазина (409), но может повторяться в другом", async () => {
    const pcs = await unitId(owner.cookie, "pcs");
    const first = await (await createProduct(owner.cookie, { name: "A", unitId: pcs, salePrice: "1", barcodes: ["11112222"] })).json();
    const dup = await createProduct(owner.cookie, { name: "B", unitId: pcs, salePrice: "1", barcodes: ["11112222"] });
    expect(dup.status).toBe(409);
    expect((await addBarcode(first.id, owner.cookie, { code: "11112222" })).status).toBe(409);

    const sameInRequest = await createProduct(owner.cookie, { name: "C", unitId: pcs, salePrice: "1", barcodes: ["99998888", "99998888"] });
    expect(sameInRequest.status).toBe(409);

    // Неудачное создание не оставляет товар (транзакция откатывается).
    const list = await (await call(productsGet, "GET", "/api/v1/products", owner.cookie)).json();
    expect(list.items.map((p: { name: string }) => p.name)).toEqual(["A"]);

    const other = await registerOwner("other@example.com");
    const ok = await createProduct(other.cookie, {
      name: "Чужой",
      unitId: await unitId(other.cookie, "pcs"),
      salePrice: "1",
      barcodes: ["11112222"],
    });
    expect(ok.status).toBe(201);
  });

  it("добавление штрихкода к товару; неизвестный товар — 404", async () => {
    const p = await (await createProduct(owner.cookie, { name: "A", unitId: await unitId(owner.cookie, "pcs"), salePrice: "1" })).json();
    expect((await addBarcode(p.id, owner.cookie, { code: "55556666" })).status).toBe(201);
    expect((await addBarcode("00000000-0000-4000-8000-000000000000", owner.cookie, { code: "77778888" })).status).toBe(404);
    const list = await (await call(productsGet, "GET", "/api/v1/products?barcode=55556666", owner.cookie)).json();
    expect(list.items).toHaveLength(1);
  });

  it("поиск по названию (без учёта регистра), страницы", async () => {
    const pcs = await unitId(owner.cookie, "pcs");
    for (const name of ["Хлеб белый", "Хлеб чёрный", "Молоко"]) {
      await createProduct(owner.cookie, { name, unitId: pcs, salePrice: "1000" });
    }
    const byName = await (await call(productsGet, "GET", "/api/v1/products?search=" + encodeURIComponent("ХЛЕБ"), owner.cookie)).json();
    expect(byName.items.map((p: { name: string }) => p.name)).toEqual(["Хлеб белый", "Хлеб чёрный"]);
    expect(byName.total).toBe(2);

    const page2 = await (await call(productsGet, "GET", "/api/v1/products?page=2&pageSize=2", owner.cookie)).json();
    expect(page2.items).toHaveLength(1);
    expect(page2.total).toBe(3);
  });

  it("PATCH: цена, деактивация; весовой со штучной единицей нельзя; чужой товар — 404", async () => {
    const pcs = await unitId(owner.cookie, "pcs");
    const p = await (await createProduct(owner.cookie, { name: "A", unitId: pcs, salePrice: "1000" })).json();

    const upd = await patch(p.id, owner.cookie, { salePrice: "1500.5", isActive: false });
    expect(upd.status).toBe(200);
    expect(await upd.json()).toMatchObject({ salePrice: "1500.50", isActive: false });

    expect((await patch(p.id, owner.cookie, { isWeighed: true })).status).toBe(422);
    expect((await patch(p.id, owner.cookie, {})).status).toBe(422);

    const other = await registerOwner("other@example.com");
    expect((await patch(p.id, other.cookie, { name: "hacked" })).status).toBe(404);
  });

  it("единица другого магазина — 422", async () => {
    const other = await registerOwner("other@example.com");
    const foreignUnit = await unitId(other.cookie, "pcs");
    const res = await createProduct(owner.cookie, { name: "A", unitId: foreignUnit, salePrice: "1" });
    expect(res.status).toBe(422);
  });

  it("магазины не видят товары друг друга", async () => {
    await createProduct(owner.cookie, { name: "Мой", unitId: await unitId(owner.cookie, "pcs"), salePrice: "1" });
    const other = await registerOwner("other@example.com");
    const list = await (await call(productsGet, "GET", "/api/v1/products", other.cookie)).json();
    expect(list.items).toEqual([]);
  });
});

describe("права и закупочная цена", () => {
  let product: { id: string };

  beforeEach(async () => {
    product = await (await createProduct(owner.cookie, { name: "A", unitId: await unitId(owner.cookie, "pcs"), salePrice: "1000" })).json();
    await db.query("UPDATE products SET avg_cost = 700 WHERE id = $1", [product.id]);
  });

  it("без входа — 401", async () => {
    expect((await call(productsGet, "GET", "/api/v1/products")).status).toBe(401);
  });

  it("кассир видит товары без закупочной цены (поля нет в ответе)", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const res = await call(productsGet, "GET", "/api/v1/products", cashier);
    expect(res.status).toBe(200);
    const [p] = (await res.json()).items;
    expect(p.salePrice).toBe("1000.00");
    expect(p).not.toHaveProperty("avgCost");
  });

  it("владелец, админ и кладовщик видят закупочную цену", async () => {
    const cookies = [owner.cookie, await staff(owner.tenantId, "ADMIN"), await staff(owner.tenantId, "STOREKEEPER")];
    for (const cookie of cookies) {
      const [p] = (await (await call(productsGet, "GET", "/api/v1/products", cookie)).json()).items;
      expect(p.avgCost).toBe("700.00");
    }
  });

  it("закупочная цена не задаётся через API", async () => {
    const res = await createProduct(owner.cookie, {
      name: "B",
      unitId: await unitId(owner.cookie, "pcs"),
      salePrice: "1",
      avgCost: "999",
    });
    expect((await res.json()).avgCost).toBe("0.00");
    expect((await patch(product.id, owner.cookie, { avgCost: "1" })).status).toBe(422);
  });

  it("запись каталога запрещена кассиру и кладовщику (403)", async () => {
    for (const cookie of [await staff(owner.tenantId, "CASHIER"), await staff(owner.tenantId, "STOREKEEPER")]) {
      const body = { name: "X", unitId: await unitId(owner.cookie, "pcs"), salePrice: "1" };
      expect((await createProduct(cookie, body)).status).toBe(403);
      expect((await patch(product.id, cookie, { name: "X" })).status).toBe(403);
      expect((await addBarcode(product.id, cookie, { code: "12345678" })).status).toBe(403);
      expect((await call(unitsGet, "GET", "/api/v1/units", cookie)).status).toBe(403);
      expect((await call(categoriesPost, "POST", "/api/v1/categories", cookie, { name: "X" })).status).toBe(403);
    }
  });

  it("админ может править каталог", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    expect((await patch(product.id, admin, { name: "Renamed" })).status).toBe(200);
  });
});
