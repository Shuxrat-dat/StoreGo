import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as setupGet, POST as setupPost } from "@/app/api/v1/equipment/scale/setup/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { prisma } from "@/lib/db";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const json = (cookie: string, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function registerOwner(login: string) {
  const res = await registerRoute(
    new Request("http://localhost/api/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
    }),
  );
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

let owner: Awaited<ReturnType<typeof registerOwner>>;
let kg: string;

const create = async (name: string, extra: Record<string, unknown> = {}) => {
  const res = await productsPost(json(owner.cookie, "POST", "/api/v1/products", { name, unitId: kg, isWeighed: true, salePrice: "10000", ...extra }));
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
};
const post = (body: unknown, cookie = owner.cookie) => setupPost(json(cookie, "POST", "/api/v1/equipment/scale/setup", body));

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
  kg = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'kg'", [owner.tenantId])).rows[0].id;
});

describe("подготовка весовых товаров", () => {
  it("GET отдаёт весовые товары с подсказкой категории; без входа 401", async () => {
    await create("Сыр Gouda");
    await create("Miller");
    const res = await setupGet(json(owner.cookie, "GET", "/api/v1/equipment/scale/setup"));
    const data = await res.json();
    expect(data.products.map((p: { name: string; suggested: string | null }) => [p.name, p.suggested])).toEqual([
      ["Miller", null],
      ["Сыр Gouda", "Молочные продукты"],
    ]);
    expect((await setupGet(new Request("http://localhost/api/v1/equipment/scale/setup"))).status).toBe(401);
  });

  it("категории: берёт существующую по названию, создаёт новую, пишет в журнал", async () => {
    const a = await create("Анор");
    const b = await create("Сыр");
    await db.query("INSERT INTO categories (tenant_id, name, updated_at) VALUES ($1, 'Молочные продукты', now())", [owner.tenantId]);
    const res = await post({ kind: "categories", rows: [{ productId: a, categoryName: "Фрукты" }, { productId: b, categoryName: "молочные продукты" }] });
    expect(await res.json()).toEqual({ updated: 2, created: 1 });
    const rows = (await db.query("SELECT p.name, c.name AS cat FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.name")).rows;
    expect(rows).toEqual([{ name: "Анор", cat: "Фрукты" }, { name: "Сыр", cat: "Молочные продукты" }]);
    expect((await db.query("SELECT 1 FROM audit_log WHERE action = 'weighed.setup'")).rowCount).toBe(1);
  });

  it("PLU: назначает, повтор ничего не меняет, занятый/повторный/9999 отклоняются целиком", async () => {
    const a = await create("A");
    const b = await create("B");
    const c = await create("C", { plu: "150" });
    expect(await (await post({ kind: "plu", rows: [{ productId: a, plu: 100 }, { productId: b, plu: 101 }] })).json()).toEqual({ assigned: 2, skipped: 0 });
    expect(await (await post({ kind: "plu", rows: [{ productId: a, plu: 105 }, { productId: b, plu: 106 }] })).json()).toEqual({ assigned: 0, skipped: 2 });
    expect((await db.query("SELECT plu FROM products WHERE id = $1", [a])).rows[0].plu).toBe("100");

    const d = await create("D");
    expect((await post({ kind: "plu", rows: [{ productId: d, plu: 150 }] })).status).toBe(409);
    expect((await post({ kind: "plu", rows: [{ productId: d, plu: 9999 }] })).status).toBe(422);
    expect((await post({ kind: "plu", rows: [{ productId: d, plu: 200 }, { productId: c, plu: 200 }] })).status).toBe(422);
    expect((await db.query("SELECT plu FROM products WHERE id = $1", [d])).rows[0].plu).toBeNull();
  });

  it("чужой магазин не виден и не меняется", async () => {
    const other = await registerOwner("beta@example.com");
    const otherKg = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'kg'", [other.tenantId])).rows[0].id;
    const res = await productsPost(json(other.cookie, "POST", "/api/v1/products", { name: "Чужой", unitId: otherKg, isWeighed: true, salePrice: "1" }));
    const foreign = (await res.json()).id as string;
    expect((await post({ kind: "plu", rows: [{ productId: foreign, plu: 100 }] })).status).toBe(422);
    expect((await db.query("SELECT plu FROM products WHERE id = $1", [foreign])).rows[0].plu).toBeNull();
  });
});
