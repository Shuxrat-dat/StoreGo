import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as packagesPost } from "@/app/api/v1/products/[id]/packages/route";
import { POST as restorePost } from "@/app/api/v1/products/[id]/restore/route";
import { DELETE as productDelete, PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { GET as productsGet, POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { prisma } from "@/lib/db";
import { getCurrentUser, hashToken } from "@/modules/auth/service";
import { getPosCatalog } from "@/modules/inventory/service";
import { getTestUrls } from "./test-env.cjs";

// Удаление товара и архив (G2, D90).

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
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

let owner: Awaited<ReturnType<typeof registerOwner>>;

async function createProduct(name: string, barcodes: string[] = []) {
  const pcs = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [owner.tenantId])).rows[0].id;
  const res = await productsPost(req("POST", "/api/v1/products", owner.cookie, { name, unitId: pcs, salePrice: "5000", barcodes }));
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}
const remove = (id: string, cookie = owner.cookie) => productDelete(req("DELETE", `/api/v1/products/${id}`, cookie), { params: Promise.resolve({ id }) });
const restore = (id: string, cookie = owner.cookie) => restorePost(req("POST", `/api/v1/products/${id}/restore`, cookie), { params: Promise.resolve({ id }) });
const receive = (id: string, qty: string) => purchasesPost(req("POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: id, qty, unitCost: "3000" }] }));
const list = async (query = "") => (await (await productsGet(req("GET", `/api/v1/products${query}`, owner.cookie))).json()).items.map((p: { name: string }) => p.name);
const posNames = async () => (await getPosCatalog(await getCurrentUser(owner.cookie.split("=")[1]))).products.map((p) => p.name);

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
});

describe("удаление товара", () => {
  it("товар без истории удаляется полностью вместе со штрихкодами и упаковками", async () => {
    const id = await createProduct("Ошибка ввода", ["DEL-0001"]);
    await packagesPost(req("POST", `/api/v1/products/${id}/packages`, owner.cookie, { name: "Блок", qty: "10", salePrice: "45000", barcodes: ["DEL-0002"] }), { params: Promise.resolve({ id }) });
    const res = await remove(id);
    expect(await res.json()).toEqual({ productId: id, result: "deleted" });
    expect((await db.query("SELECT count(*)::int AS n FROM products")).rows[0].n).toBe(0);
    expect((await db.query("SELECT count(*)::int AS n FROM barcodes")).rows[0].n).toBe(0);
    expect((await db.query("SELECT count(*)::int AS n FROM product_packages")).rows[0].n).toBe(0);
    expect((await db.query("SELECT details FROM audit_log WHERE action = 'product.delete'")).rows).toEqual([{ details: { name: "Ошибка ввода" } }]);
    await createProduct("Новый", ["DEL-0001"]);
  });

  it("товар с приходом уходит в архив вместе с остатком: нет в списке и на кассе, приход и правка запрещены", async () => {
    const id = await createProduct("Сок", ["SOK-0001"]);
    await createProduct("Вода");
    expect((await receive(id, "10")).status).toBe(201);
    expect(await (await remove(id)).json()).toEqual({ productId: id, result: "archived" });

    const row = (await db.query("SELECT is_active, archived_at IS NOT NULL AS archived FROM products WHERE id = $1", [id])).rows[0];
    expect(row).toEqual({ is_active: false, archived: true });
    expect((await db.query("SELECT qty::text FROM stock_balances WHERE product_id = $1", [id])).rows[0].qty).toBe("10.000");
    expect(await list()).toEqual(["Вода"]);
    expect(await list("?archived=true")).toEqual(["Сок"]);
    expect(await posNames()).toEqual(["Вода"]);
    expect((await db.query("SELECT details FROM audit_log WHERE action = 'product.archive'")).rows).toEqual([{ details: { name: "Сок", qty: "10" } }]);

    const purchase = await receive(id, "1");
    expect((await purchase.json()).error.details.reason).toBe("PRODUCT_ARCHIVED");
    const patch = await productPatch(req("PATCH", `/api/v1/products/${id}`, owner.cookie, { isActive: true }), { params: Promise.resolve({ id }) });
    expect((await patch.json()).error.details.reason).toBe("PRODUCT_ARCHIVED");

    const registerId = (await (await registersGet(req("GET", "/api/v1/registers", owner.cookie))).json())[0].id;
    const shiftId = (await (await openPost(req("POST", "/api/v1/shifts/open", owner.cookie, { registerId, openingCash: "0" }))).json()).id;
    const sale = await salesPost(req("POST", "/api/v1/sales", owner.cookie, { clientUuid: randomUUID(), shiftId, items: [{ productId: id, qty: "1", unitPrice: "5000" }], payments: [{ method: "CASH", amount: "5000" }] }));
    expect(sale.status).toBe(422);
  });

  it("возврат из архива: товар снова в списке и на кассе, остаток прежний; повторное удаление снова архивирует", async () => {
    const id = await createProduct("Сок");
    await receive(id, "10");
    await remove(id);
    const back = await restore(id);
    expect(back.status).toBe(200);
    expect(await back.json()).toMatchObject({ isActive: true, archivedAt: null });
    expect(await list()).toEqual(["Сок"]);
    expect(await posNames()).toEqual(["Сок"]);
    expect((await db.query("SELECT qty::text FROM stock_balances WHERE product_id = $1", [id])).rows[0].qty).toBe("10.000");
    expect(await (await remove(id)).json()).toMatchObject({ result: "archived" });
  });

  it("кассир — 403, чужая организация — 404", async () => {
    const id = await createProduct("Сок");
    const c = await cashier(owner.tenantId);
    expect((await remove(id, c)).status).toBe(403);
    expect((await restore(id, c)).status).toBe(403);
    const other = await registerOwner("beta@example.com");
    expect((await remove(id, other.cookie)).status).toBe(404);
    expect((await restore(id, other.cookie)).status).toBe(404);
    expect(await list()).toEqual(["Сок"]);
  });
});
