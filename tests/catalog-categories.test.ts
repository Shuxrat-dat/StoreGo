import { hash } from "@node-rs/argon2";
import { Client } from "pg";
import { POST as loginPost } from "@/app/api/v1/admin/auth/login/route";
import { GET as categoriesGet } from "@/app/api/v1/admin/catalog/categories/route";
import { POST as catalogPost } from "@/app/api/v1/admin/catalog/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const ARGON2ID = 2;
const LOGIN = "catalog-categories-admin@example.test";
const PASSWORD = "correct-horse-battery-12";
const { ownerUrl, dbName } = getTestUrls();
let db: Client;
let passwordHash: string;
let admin: string;

const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const add = (barcode: string, category: string) => catalogPost(req("POST", "/api/v1/admin/catalog", admin, { barcode, name: `Товар ${barcode}`, category }));
const categories = (cookie: string | undefined = admin) => categoriesGet(req("GET", "/api/v1/admin/catalog/categories", cookie));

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
  await db.query("DELETE FROM catalog_directory");
  for (const table of ["platform_audit", "platform_sessions", "platform_login_attempts", "platform_admins"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO platform_admins (login, password_hash, full_name, is_active, updated_at) VALUES ($1, $2, 'Categories Admin', true, now())", [LOGIN, passwordHash]);
  const res = await loginPost(req("POST", "/api/v1/admin/auth/login", undefined, { login: LOGIN, password: PASSWORD }));
  expect(res.status).toBe(200);
  admin = res.headers.get("set-cookie")!.split(";")[0];
});

describe("быстрый ввод: категории справочника", () => {
  it("пусто, пока нет записей с категорией (записи без категории не считаются)", async () => {
    await add("1111111111111", "");
    const res = await categories();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [] });
  });

  it("категории с числом записей: больше записей выше, при равенстве по алфавиту", async () => {
    await add("1111111111111", "Молочка");
    await add("2222222222222", "Молочка");
    await add("3333333333333", "Выпечка");
    await add("4444444444444", "Бакалея");
    await add("5555555555555", "");
    const data = await (await categories()).json();
    expect(data.items).toEqual([
      { category: "Молочка", total: 2 },
      { category: "Бакалея", total: 1 },
      { category: "Выпечка", total: 1 },
    ]);
  });

  it("без входа 401; функция базы без сессии администратора закрыта", async () => {
    expect((await categories("")).status).toBe(401);
    await expect(prisma.$queryRawUnsafe(`SELECT * FROM admin_catalog_categories('${hashToken("no-session")}')`)).rejects.toThrow(/ADMIN_UNAUTHENTICATED/);
  });
});
