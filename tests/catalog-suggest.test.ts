import { hash } from "@node-rs/argon2";
import { Client } from "pg";
import { POST as loginPost } from "@/app/api/v1/admin/auth/login/route";
import { PATCH as itemPatch } from "@/app/api/v1/admin/catalog/[id]/route";
import { GET as catalogGet } from "@/app/api/v1/admin/catalog/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as categoriesPost } from "@/app/api/v1/categories/route";
import { GET as lookupGet } from "@/app/api/v1/catalog/lookup/route";
import { POST as suggestPost } from "@/app/api/v1/catalog/suggest/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { MAX_PENDING_SUGGESTIONS } from "@/modules/catalog/directory";
import { getTestUrls } from "./test-env.cjs";

const ARGON2ID = 2;
const LOGIN = "catalog-suggest-admin@example.test";
const PASSWORD = "correct-horse-battery-12";
const { ownerUrl, dbName } = getTestUrls();
let db: Client;
let passwordHash: string;
let admin: string;

const json = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const suggest = (cookie: string | undefined, body: unknown) => suggestPost(json(cookie, "POST", "/api/v1/catalog/suggest", body));
const lookup = (cookie: string, code: string) => lookupGet(json(cookie, "GET", `/api/v1/catalog/lookup?barcode=${code}`));
const adminList = (query: string) => catalogGet(json(admin, "GET", `/api/v1/admin/catalog${query}`));
const setStatus = (id: string, status: string) => itemPatch(json(admin, "PATCH", `/api/v1/admin/catalog/${id}`, { status }), { params: Promise.resolve({ id }) });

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

async function staff(tenantId: string, role: "ADMIN" | "CASHIER" | "STOREKEEPER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

// Товар магазина с категорией и штрихкодом; возвращает id товара.
async function product(cookie: string, o: { name: string; barcode: string; unitCode?: string; category?: string }) {
  const units = (await (await unitsGet(json(cookie, "GET", "/api/v1/units"))).json()).items as { id: string; code: string }[];
  let categoryId: string | null = null;
  if (o.category) {
    const cat = await categoriesPost(json(cookie, "POST", "/api/v1/categories", { name: o.category }));
    expect(cat.status).toBe(201);
    categoryId = (await cat.json()).id;
  }
  const res = await productsPost(
    json(cookie, "POST", "/api/v1/products", { name: o.name, unitId: units.find((u) => u.code === (o.unitCode ?? "pcs"))!.id, categoryId, salePrice: "5000", barcodes: [o.barcode] }),
  );
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

beforeAll(async () => {
  expect(dbName.endsWith("_test")).toBe(true);
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
  passwordHash = await hash(PASSWORD, { algorithm: ARGON2ID });
});
afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  await db.query("DELETE FROM catalog_directory");
  for (const table of ["platform_audit", "platform_sessions", "platform_login_attempts", "platform_admins"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO platform_admins (login, password_hash, full_name, is_active, updated_at) VALUES ($1, $2, 'Suggest Admin', true, now())", [LOGIN, passwordHash]);
  const res = await loginPost(json(undefined, "POST", "/api/v1/admin/auth/login", { login: LOGIN, password: PASSWORD }));
  expect(res.status).toBe(200);
  admin = res.headers.get("set-cookie")!.split(";")[0];
});

describe("предложение магазина в общий справочник", () => {
  it("создаёт запись на проверку из данных самого товара; подмена полей в запросе игнорируется", async () => {
    const owner = await registerOwner("owner@example.com");
    const id = await product(owner.cookie, { name: "Молоко 1 л", barcode: "7770001112223", unitCode: "l", category: "Молочка" });
    const res = await suggest(owner.cookie, { productId: id, barcode: "7770001112223", name: "Подмена", category: "Подмена", unitCode: "kg", status: "APPROVED" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "CREATED" });
    const { rows } = await db.query("SELECT name, category, unit_code, status, source, suggested_by_tenant FROM catalog_directory WHERE barcode = '7770001112223'");
    expect(rows).toEqual([{ name: "Молоко 1 л", category: "Молочка", unit_code: "l", status: "PENDING", source: "STORE", suggested_by_tenant: owner.tenantId }]);
  });

  it("пока не одобрено, другие магазины подсказки не видят; после одобрения видят; админ видит в очереди «на проверке»", async () => {
    const owner = await registerOwner("owner@example.com");
    const other = await registerOwner("other@example.com");
    const id = await product(owner.cookie, { name: "Кефир", barcode: "7770001112223" });
    await suggest(owner.cookie, { productId: id, barcode: "7770001112223" });
    expect((await (await lookup(other.cookie, "7770001112223")).json()).found).toBe(false);
    const queue = await (await adminList("?status=PENDING")).json();
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0]).toMatchObject({ barcode: "7770001112223", name: "Кефир", source: "STORE", status: "PENDING" });
    expect(queue.counts.PENDING).toBe(1);
    expect(JSON.stringify(queue)).not.toContain(owner.tenantId);
    expect((await setStatus(queue.items[0].id, "APPROVED")).status).toBe(200);
    expect(await (await lookup(other.cookie, "7770001112223")).json()).toMatchObject({ found: true, item: { name: "Кефир" } });
  });

  it("повтор и предложение того же штрихкода другим магазином — EXISTS; отклонённую запись не вернуть", async () => {
    const owner = await registerOwner("owner@example.com");
    const other = await registerOwner("other@example.com");
    const a = await product(owner.cookie, { name: "Кефир", barcode: "7770001112223" });
    const b = await product(other.cookie, { name: "Кефир другой", barcode: "7770001112223" });
    expect(await (await suggest(owner.cookie, { productId: a, barcode: "7770001112223" })).json()).toEqual({ result: "CREATED" });
    expect(await (await suggest(owner.cookie, { productId: a, barcode: "7770001112223" })).json()).toEqual({ result: "EXISTS" });
    expect(await (await suggest(other.cookie, { productId: b, barcode: "7770001112223" })).json()).toEqual({ result: "EXISTS" });
    const id = (await (await adminList("")).json()).items[0].id as string;
    await setStatus(id, "REJECTED");
    expect(await (await suggest(owner.cookie, { productId: a, barcode: "7770001112223" })).json()).toEqual({ result: "EXISTS" });
    expect((await db.query("SELECT status FROM catalog_directory WHERE barcode = '7770001112223'")).rows).toEqual([{ status: "REJECTED" }]);
    // Запись, уже заведённая администратором, тоже не перезаписывается.
    await db.query("INSERT INTO catalog_directory (barcode, name, status, source, updated_at) VALUES ('8880001112223', 'Админская', 'APPROVED', 'ADMIN', now())");
    const c = await product(owner.cookie, { name: "Своя", barcode: "8880001112223" });
    expect(await (await suggest(owner.cookie, { productId: c, barcode: "8880001112223" })).json()).toEqual({ result: "EXISTS" });
    expect((await db.query("SELECT name FROM catalog_directory WHERE barcode = '8880001112223'")).rows).toEqual([{ name: "Админская" }]);
  });

  it(`не больше ${MAX_PENDING_SUGGESTIONS} предложений магазина на проверке; у другого магазина свой счётчик`, async () => {
    const owner = await registerOwner("owner@example.com");
    const other = await registerOwner("other@example.com");
    await db.query(
      `INSERT INTO catalog_directory (barcode, name, status, source, suggested_by_tenant, updated_at)
       SELECT 'L' || lpad(g::text, 6, '0'), 'Тест ' || g, 'PENDING', 'STORE', $1::uuid, now() FROM generate_series(1, $2::int) g`,
      [owner.tenantId, MAX_PENDING_SUGGESTIONS],
    );
    const id = await product(owner.cookie, { name: "Лишний", barcode: "7770001112223" });
    expect(await (await suggest(owner.cookie, { productId: id, barcode: "7770001112223" })).json()).toEqual({ result: "LIMIT" });
    const otherId = await product(other.cookie, { name: "Чужой", barcode: "7770001112224" });
    expect(await (await suggest(other.cookie, { productId: otherId, barcode: "7770001112224" })).json()).toEqual({ result: "CREATED" });
  });

  it("права и проверки: кассир 403, без входа 401, чужой товар, чужой штрихкод и плохие поля", async () => {
    const owner = await registerOwner("owner@example.com");
    const other = await registerOwner("other@example.com");
    const id = await product(owner.cookie, { name: "Кефир", barcode: "7770001112223" });
    const foreign = await product(other.cookie, { name: "Чужой", barcode: "7770001112224" });
    expect((await suggest(await staff(owner.tenantId, "CASHIER"), { productId: id, barcode: "7770001112223" })).status).toBe(403);
    expect((await suggest(await staff(owner.tenantId, "ADMIN"), { productId: id, barcode: "7770001112223" })).status).toBe(200);
    expect((await suggest(undefined, { productId: id, barcode: "7770001112223" })).status).toBe(401);
    expect((await suggest(owner.cookie, { productId: foreign, barcode: "7770001112224" })).status).toBe(404);
    expect((await suggest(owner.cookie, { productId: id, barcode: "7770001112224" })).status).toBe(404);
    expect((await suggest(owner.cookie, { productId: "not-a-uuid", barcode: "7770001112223" })).status).toBe(422);
    expect((await suggest(owner.cookie, { productId: id, barcode: "12" })).status).toBe(422);
    expect((await db.query("SELECT count(*)::int AS n FROM catalog_directory WHERE barcode = '7770001112224'")).rows[0].n).toBe(0);
  });
});
