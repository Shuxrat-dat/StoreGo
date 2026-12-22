import { hash } from "@node-rs/argon2";
import sharp from "sharp";
import { Client } from "pg";
import { POST as loginPost } from "@/app/api/v1/admin/auth/login/route";
import { DELETE as itemDelete, PATCH as itemPatch } from "@/app/api/v1/admin/catalog/[id]/route";
import { DELETE as imageDelete, GET as imageGet, PUT as imagePut } from "@/app/api/v1/admin/catalog/[id]/image/route";
import { POST as importPost } from "@/app/api/v1/admin/catalog/import/route";
import { GET as catalogGet, POST as catalogPost } from "@/app/api/v1/admin/catalog/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as lookupGet } from "@/app/api/v1/catalog/lookup/route";
import { POST as fromCatalogPost } from "@/app/api/v1/products/[id]/image/from-catalog/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { POST as categoriesPost } from "@/app/api/v1/categories/route";
import { TEMPLATE_CSV } from "@/components/admin/catalog-api";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const ARGON2ID = 2;
const LOGIN = "catalog-admin@example.test";
const PASSWORD = "correct-horse-battery-12";
const { ownerUrl, dbName } = getTestUrls();
let db: Client;
let passwordHash: string;
let admin: string; // cookie администратора продукта

type Opts = { cookie?: string; body?: BodyInit | null; json?: unknown; origin?: string | null };
function req(method: string, path: string, { cookie, body, json, origin = "http://localhost" }: Opts = {}) {
  const headers: Record<string, string> = {};
  if (json !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (origin !== null) headers.origin = origin;
  return new Request(`http://localhost${path}`, { method, headers, body: json !== undefined ? JSON.stringify(json) : body });
}

const create = (json: unknown, o: Opts = {}) => catalogPost(req("POST", "/api/v1/admin/catalog", { cookie: admin, json, ...o }));
const list = (query = "", cookie = admin) => catalogGet(req("GET", `/api/v1/admin/catalog${query}`, { cookie }));
const patch = (id: string, json: unknown, cookie = admin) => itemPatch(req("PATCH", `/api/v1/admin/catalog/${id}`, { cookie, json }), { params: Promise.resolve({ id }) });
const remove = (id: string) => itemDelete(req("DELETE", `/api/v1/admin/catalog/${id}`, { cookie: admin }), { params: Promise.resolve({ id }) });

async function photo(width = 1200, height = 900) {
  return sharp({ create: { width, height, channels: 3, background: "#c0392b" } }).jpeg().toBuffer();
}
const form = (file: Blob, name = "p.jpg") => {
  const f = new FormData();
  f.append("file", file, name);
  return f;
};
const putImage = (id: string, body: FormData) => imagePut(req("PUT", `/api/v1/admin/catalog/${id}/image`, { cookie: admin, body }), { params: Promise.resolve({ id }) });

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

const json = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const lookup = (cookie: string | undefined, code: string) => lookupGet(json(cookie, "GET", `/api/v1/catalog/lookup?barcode=${encodeURIComponent(code)}`));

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
  await db.query("INSERT INTO platform_admins (login, password_hash, full_name, is_active, updated_at) VALUES ($1, $2, 'Catalog Admin', true, now())", [LOGIN, passwordHash]);
  const res = await loginPost(req("POST", "/api/v1/admin/auth/login", { json: { login: LOGIN, password: PASSWORD } }));
  expect(res.status).toBe(200);
  admin = res.headers.get("set-cookie")!.split(";")[0];
});

describe("админка: записи справочника", () => {
  it("создаёт запись; тот же штрихкод — 409; неверные поля — 422; без входа — 401; без Origin — отказ", async () => {
    const res = await create({ barcode: "4006381333931", name: "  Молоко 1 л  ", category: "Молочка", unitCode: "l" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ barcode: "4006381333931", name: "Молоко 1 л", category: "Молочка", unitCode: "l", status: "APPROVED", source: "ADMIN", hasImage: false });

    const dup = await create({ barcode: "4006381333931", name: "Другой" });
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.details.reason).toBe("BARCODE_TAKEN");
    for (const bad of [{ barcode: "12", name: "X" }, { barcode: "12345678", name: "" }, { barcode: "12345678", name: "X", unitCode: "Штуки" }, { barcode: "bad code!", name: "X" }, { barcode: "12345678", name: "X", status: "WHAT" }]) {
      expect((await create(bad)).status).toBe(422);
    }
    expect((await catalogPost(req("POST", "/api/v1/admin/catalog", { json: { barcode: "12345678", name: "X" } }))).status).toBe(401);
    expect((await create({ barcode: "12345678", name: "X" }, { origin: null })).status).toBeGreaterThanOrEqual(400);
    expect((await db.query("SELECT count(*)::int AS n FROM catalog_directory")).rows[0].n).toBe(1);
  });

  it("список: поиск по штрихкоду, названию и категории, фильтр по статусу, счётчики, страницы", async () => {
    await create({ barcode: "1111111111111", name: "Хлеб белый", category: "Выпечка" });
    await create({ barcode: "2222222222222", name: "Молоко", category: "Молочка" });
    await create({ barcode: "3333333333333", name: "Кефир", category: "Молочка", status: "PENDING" });
    const all = await (await list()).json();
    expect(all.total).toBe(3);
    expect(all.counts).toEqual({ APPROVED: 2, PENDING: 1, REJECTED: 0 });
    expect((await (await list("?q=молоч")).json()).items.map((i: { name: string }) => i.name).sort()).toEqual(["Кефир", "Молоко"]);
    expect((await (await list("?q=2222")).json()).items).toHaveLength(1);
    expect((await (await list("?status=PENDING")).json()).items.map((i: { name: string }) => i.name)).toEqual(["Кефир"]);
    expect((await (await list("?q=%25")).json()).total).toBe(0); // знак % ищется как обычный
    expect((await list("?status=BAD")).status).toBe(422);
    expect((await catalogGet(req("GET", "/api/v1/admin/catalog"))).status).toBe(401);
  });

  it("правка полей и статуса, смена штрихкода на занятый — 409, неизвестная запись — 404, пустая правка — 422, удаление", async () => {
    const a = await (await create({ barcode: "1111111111111", name: "A" })).json();
    await create({ barcode: "2222222222222", name: "B" });
    expect(await (await patch(a.id, { name: "A2", category: "Кат", unitCode: "kg", status: "REJECTED" })).json()).toMatchObject({ name: "A2", category: "Кат", unitCode: "kg", status: "REJECTED" });
    expect((await patch(a.id, { barcode: "2222222222222" })).status).toBe(409);
    expect((await patch(a.id, {})).status).toBe(422);
    expect((await patch("5b3c3a24-0000-4000-8000-000000000000", { name: "X" })).status).toBe(404);
    expect((await remove(a.id)).status).toBe(200);
    expect((await remove(a.id)).status).toBe(404);
  });
});

describe("админка: фото записи", () => {
  it("загрузка сжимает до 800 px WebP, просмотр отдаёт WebP, повторная загрузка заменяет, удаление убирает", async () => {
    const item = await (await create({ barcode: "1111111111111", name: "Молоко" })).json();
    const res = await putImage(item.id, form(new Blob([new Uint8Array(await photo())], { type: "image/jpeg" })));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: item.id, width: 800, height: 600 });
    expect((await (await list()).json()).items[0].hasImage).toBe(true);
    const view = await imageGet(req("GET", `/api/v1/admin/catalog/${item.id}/image`, { cookie: admin }), { params: Promise.resolve({ id: item.id }) });
    expect(view.headers.get("content-type")).toBe("image/webp");
    expect(Buffer.from(await view.arrayBuffer()).subarray(8, 12).toString()).toBe("WEBP");
    expect((await putImage(item.id, form(new Blob([new Uint8Array(await photo(300, 300))], { type: "image/jpeg" })))).status).toBe(200);
    expect((await imageDelete(req("DELETE", `/api/v1/admin/catalog/${item.id}/image`, { cookie: admin }), { params: Promise.resolve({ id: item.id }) })).status).toBe(200);
    expect((await (await list()).json()).items[0].hasImage).toBe(false);
    expect((await imageGet(req("GET", `/api/v1/admin/catalog/${item.id}/image`, { cookie: admin }), { params: Promise.resolve({ id: item.id }) })).status).toBe(404);
  });

  it("не картинка и слишком большой файл — 422; запись не меняется", async () => {
    const item = await (await create({ barcode: "1111111111111", name: "Молоко" })).json();
    expect((await putImage(item.id, form(new Blob(["hello"], { type: "image/jpeg" })))).status).toBe(422);
    expect((await putImage(item.id, form(new Blob([new Uint8Array(6 * 1024 * 1024).fill(1)], { type: "image/jpeg" })))).status).toBe(422);
    expect((await (await list()).json()).items[0].hasImage).toBe(false);
  });
});

describe("админка: загрузка из файла", () => {
  const csv = [
    "barcode,name,category,unit",
    "1111111111111,Хлеб белый,Выпечка,шт",
    "2222222222222,Молоко,Молочка,л",
    "3333333333333,Яблоки,Фрукты,кг",
    "bad,Неверный штрихкод,,",
    "4444444444444,,,",
    "1111111111111,Дубль в файле,,",
    "5555555555555,Странная единица,,пачка",
  ].join("\n");
  const importFile = (text: string, name = "directory.csv") => importPost(req("POST", "/api/v1/admin/catalog/import", { cookie: admin, body: form(new Blob([text], { type: "text/csv" }), name) }));

  it("создаёт записи, ошибочные строки не мешают остальным и перечислены; повторная загрузка обновляет, а не дублирует; фото сохраняется", async () => {
    const res = await importFile(csv);
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ total: 7, created: 3, updated: 0 });
    expect(out.errors).toEqual([
      { row: 5, message: "barcode_invalid" },
      { row: 6, message: "name_invalid" },
      { row: 7, message: "duplicate_in_file" },
      { row: 8, message: "unit_invalid" },
    ]);
    const bread = (await (await list("?q=1111111111111")).json()).items[0];
    expect(bread).toMatchObject({ name: "Хлеб белый", category: "Выпечка", unitCode: "pcs", source: "IMPORT", status: "APPROVED" });
    expect((await (await list("?q=2222222222222")).json()).items[0].unitCode).toBe("l");
    await putImage(bread.id, form(new Blob([new Uint8Array(await photo(400, 300))], { type: "image/jpeg" })));

    const again = await (await importFile("barcode,name\n1111111111111,Хлеб пшеничный\n9999999999999,Новый")).json();
    expect(again).toMatchObject({ created: 1, updated: 1 });
    const updated = (await (await list("?q=1111111111111")).json()).items[0];
    expect(updated).toMatchObject({ name: "Хлеб пшеничный", hasImage: true });
    expect((await db.query("SELECT count(*)::int AS n FROM catalog_directory")).rows[0].n).toBe(4);
  });

  it("скачиваемый шаблон CSV принимается без ошибок", async () => {
    const res = await importFile(TEMPLATE_CSV, "catalog-template.csv");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ total: 1, created: 1, errors: [] });
  });

  it("не файл — 422; без входа — 401", async () => {
    expect((await importPost(req("POST", "/api/v1/admin/catalog/import", { cookie: admin, body: new FormData() }))).status).toBe(422);
    expect((await importPost(req("POST", "/api/v1/admin/catalog/import", { body: form(new Blob([csv]), "d.csv") }))).status).toBe(401);
  });
});

describe("магазин: поиск по штрихкоду", () => {
  async function ownerWithCategory() {
    const owner = await registerOwner("owner@example.com");
    await categoriesPost(json(owner.cookie, "POST", "/api/v1/categories", { name: "МОЛОЧКА" }));
    return owner;
  }

  it("находит одобренную запись и подбирает единицу и категорию магазина (категория без учёта регистра)", async () => {
    const owner = await ownerWithCategory();
    await create({ barcode: "2222222222222", name: "Молоко", category: "молочка", unitCode: "l" });
    const res = await lookup(owner.cookie, "2222222222222");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ found: true, item: { barcode: "2222222222222", name: "Молоко", categoryName: "молочка", unitCode: "l", hasImage: false } });
    const units = (await (await unitsGet(json(owner.cookie, "GET", "/api/v1/units"))).json()).items as { id: string; code: string }[];
    expect(body.unitId).toBe(units.find((u) => u.code === "l")!.id);
    expect(body.categoryId).toEqual(expect.any(String));
    expect(JSON.stringify(body)).not.toMatch(/price|tenant/i);
  });

  it("нет записи, неодобренная запись, неизвестная единица или категория: без подстановки лишнего", async () => {
    const owner = await registerOwner("owner@example.com");
    expect(await (await lookup(owner.cookie, "7777777777777")).json()).toEqual({ found: false, unitId: null, categoryId: null });
    await create({ barcode: "3333333333333", name: "Кефир", status: "PENDING" });
    await create({ barcode: "4444444444444", name: "Сок", status: "REJECTED" });
    expect((await (await lookup(owner.cookie, "3333333333333")).json()).found).toBe(false);
    expect((await (await lookup(owner.cookie, "4444444444444")).json()).found).toBe(false);
    await create({ barcode: "5555555555555", name: "Конфеты", category: "Нет такой в магазине", unitCode: "box" });
    expect(await (await lookup(owner.cookie, "5555555555555")).json()).toMatchObject({ found: true, unitId: null, categoryId: null });
  });

  it("права: владелец, администратор, кладовщик и кассир (D110) могут, без входа — 401, плохой штрихкод — 422", async () => {
    const owner = await registerOwner("owner@example.com");
    await create({ barcode: "2222222222222", name: "Молоко" });
    expect((await lookup(await staff(owner.tenantId, "ADMIN"), "2222222222222")).status).toBe(200);
    expect((await lookup(await staff(owner.tenantId, "STOREKEEPER"), "2222222222222")).status).toBe(200);
    expect((await lookup(await staff(owner.tenantId, "CASHIER"), "2222222222222")).status).toBe(200);
    expect((await lookup(undefined, "2222222222222")).status).toBe(401);
    expect((await lookup(owner.cookie, "12")).status).toBe(422);
  });

  it("таблица справочника закрыта для приложения: читать можно только функциями; функции админа без сессии не работают", async () => {
    await create({ barcode: "2222222222222", name: "Молоко" });
    await expect(prisma.$queryRawUnsafe("SELECT * FROM catalog_directory")).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe("DELETE FROM catalog_directory")).rejects.toThrow();
    await expect(prisma.$queryRawUnsafe("SELECT * FROM admin_catalog_list('no-such-session', NULL, NULL, 10, 0)")).rejects.toThrow(/ADMIN_UNAUTHENTICATED/);
    expect((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM catalog_lookup('2222222222222')")).length).toBe(1);
  });
});

describe("магазин: фото из справочника", () => {
  async function productOf(cookie: string, name: string) {
    const units = (await (await unitsGet(json(cookie, "GET", "/api/v1/units"))).json()).items as { id: string; code: string }[];
    const res = await productsPost(json(cookie, "POST", "/api/v1/products", { name, unitId: units.find((u) => u.code === "pcs")!.id, salePrice: "5000" }));
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  }
  const take = (cookie: string, productId: string, catalogId: unknown) =>
    fromCatalogPost(json(cookie, "POST", `/api/v1/products/${productId}/image/from-catalog`, { catalogId }), { params: Promise.resolve({ id: productId }) });

  it("копия фото попадает в карточку товара магазина; у справочника и магазина фото живут отдельно", async () => {
    const owner = await registerOwner("owner@example.com");
    const item = await (await create({ barcode: "2222222222222", name: "Молоко" })).json();
    await putImage(item.id, form(new Blob([new Uint8Array(await photo())], { type: "image/jpeg" })));
    expect((await (await lookup(owner.cookie, "2222222222222")).json()).item.hasImage).toBe(true);
    const productId = await productOf(owner.cookie, "Молоко");
    const res = await take(owner.cookie, productId, item.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ productId, imageUrl: expect.stringMatching(/^\/api\/v1\/product-images\/[0-9a-f-]{36}$/), width: 800, height: 600 });
    const { rows } = await db.query("SELECT content_type, octet_length(data)::int AS n FROM product_images WHERE product_id = $1", [productId]);
    expect(rows).toEqual([{ content_type: "image/webp", n: expect.any(Number) }]);
    // Фото справочника можно убрать, у магазина копия остаётся.
    await imageDelete(req("DELETE", `/api/v1/admin/catalog/${item.id}/image`, { cookie: admin }), { params: Promise.resolve({ id: item.id }) });
    expect((await db.query("SELECT count(*)::int AS n FROM product_images WHERE product_id = $1", [productId])).rows[0].n).toBe(1);
  });

  it("неодобренная запись, запись без фото, чужой товар, кассир, плохой id — отказ", async () => {
    const owner = await registerOwner("owner@example.com");
    const other = await registerOwner("other@example.com");
    const pending = await (await create({ barcode: "3333333333333", name: "Кефир", status: "PENDING" })).json();
    await putImage(pending.id, form(new Blob([new Uint8Array(await photo(300, 300))], { type: "image/jpeg" })));
    const plain = await (await create({ barcode: "4444444444444", name: "Сок" })).json();
    const mine = await productOf(owner.cookie, "Молоко");
    expect((await take(owner.cookie, mine, pending.id)).status).toBe(404);
    expect((await take(owner.cookie, mine, plain.id)).status).toBe(404);
    const approved = await (await create({ barcode: "5555555555555", name: "Хлеб" })).json();
    await putImage(approved.id, form(new Blob([new Uint8Array(await photo(300, 300))], { type: "image/jpeg" })));
    expect((await take(other.cookie, mine, approved.id)).status).toBe(404); // чужой товар
    expect((await take(await staff(owner.tenantId, "CASHIER"), mine, approved.id)).status).toBe(403);
    expect((await take(owner.cookie, mine, "not-a-uuid")).status).toBe(422);
    expect((await db.query("SELECT count(*)::int AS n FROM product_images")).rows[0].n).toBe(0);
  });
});
