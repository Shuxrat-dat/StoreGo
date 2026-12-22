import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { GET as auditGet } from "@/app/api/v1/audit/route";
import { POST as loginRoute } from "@/app/api/v1/auth/login/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { withTenant } from "@/lib/tenant-context";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

type Handler = (r: Request) => Promise<Response>;
type Entry = { action: string; entity: string; entityId: string | null; details: Record<string, unknown>; user: { id: string; role: string } };

function req(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) => h(req(method, path, cookie, body));

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string, id: user.id as string };
}

async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [
    rows[0].id,
    tenantId,
    hashToken(token),
  ]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

const journal = async (cookie: string, query = "") => {
  const res = await call(auditGet, "GET", `/api/v1/audit${query}`, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as { items: Entry[]; nextBefore: string | null };
};
const actions = async (cookie: string) => (await journal(cookie)).items.map((i) => i.action);

async function product(cookie: string, price: string) {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === "pcs").id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, { name: "Sut", unitId, salePrice: price });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

const patch = (cookie: string, id: string, body: Record<string, unknown>) =>
  productPatch(req("PATCH", `/api/v1/products/${id}`, cookie, body), { params: Promise.resolve({ id }) });

let owner: Awaited<ReturnType<typeof registerOwner>>;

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

describe("журнал действий: что записывается", () => {
  it("вход, цена, приход, смена, продажа и возврат; новые записи сверху, в details нет секретов", async () => {
    const login = await loginRoute(req("POST", "/api/v1/auth/login", undefined, { login: "owner@example.com", password: "correct-horse-battery" }));
    expect(login.status).toBe(200);

    const p = await product(owner.cookie, "5000");
    expect((await patch(owner.cookie, p, { salePrice: "6000" })).status).toBe(200);
    expect((await call(purchasesPost, "POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: p, qty: "20", unitCost: "3000" }] })).status).toBe(201);

    const registerId = (await (await call(registersGet, "GET", "/api/v1/registers", owner.cookie)).json())[0].id;
    const open = await call(openPost, "POST", "/api/v1/shifts/open", owner.cookie, { registerId, openingCash: "100000" });
    expect(open.status).toBe(201);
    const shiftId = (await open.json()).id as string;
    const sale = await call(salesPost, "POST", "/api/v1/sales", owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: p, qty: "2", unitPrice: "6000" }],
      payments: [{ method: "CASH", amount: "12000" }],
    });
    expect(sale.status).toBe(201);
    const saleId = (await sale.json()).id as string;
    const saleItemId = (await (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, owner.cookie), { params: Promise.resolve({ id: saleId }) })).json()).items[0].saleItemId as string;
    const refund = await refundsPost(
      req("POST", `/api/v1/sales/${saleId}/refunds`, owner.cookie, {
        clientUuid: randomUUID(),
        shiftId,
        reason: "Brak",
        items: [{ saleItemId, qty: "1" }],
        payments: [{ method: "CASH", amount: "6000" }],
      }),
      { params: Promise.resolve({ id: saleId }) },
    );
    expect(refund.status).toBe(201);
    const close = await closePost(req("POST", `/api/v1/shifts/${shiftId}/close`, owner.cookie, { countedCash: "106000" }), { params: Promise.resolve({ id: shiftId }) });
    expect(close.status).toBe(200);

    const { items } = await journal(owner.cookie);
    expect(items.map((i) => i.action)).toEqual(["shift.close", "refund.create", "sale.create", "shift.open", "purchase.create", "product.price", "auth.login"]);
    const by = (a: string) => items.find((i) => i.action === a)!;
    expect(by("product.price")).toMatchObject({ entity: "product", entityId: p, details: { name: "Sut", from: "5000.00", to: "6000.00" } });
    expect(by("purchase.create").details).toMatchObject({ number: 1, itemsCount: 1, total: "60000.00" });
    expect(by("shift.open")).toMatchObject({ entityId: shiftId, details: { registerId, openingCash: "100000" } });
    expect(by("sale.create")).toMatchObject({ entityId: saleId, details: { number: 1, total: "12000.00", itemsCount: 1 } });
    expect(by("refund.create").details).toMatchObject({ number: 1, total: "6000.00", reason: "Brak" });
    expect(by("shift.close").details).toMatchObject({ expectedCash: "106000.00", countedCash: "106000" });
    expect(by("auth.login")).toMatchObject({ entity: "user", entityId: owner.id });
    expect(items.every((i) => i.user.id === owner.id && i.user.role === "OWNER")).toBe(true);
    expect(JSON.stringify(items)).not.toMatch(/password|token|hash/i);
  });

  it("цена: пишется только реальное изменение; правка названия и той же цены записи не создаёт", async () => {
    const p = await product(owner.cookie, "5000");
    expect((await patch(owner.cookie, p, { name: "Sut 2" })).status).toBe(200);
    expect((await patch(owner.cookie, p, { salePrice: "5000.00" })).status).toBe(200);
    expect(await actions(owner.cookie)).toEqual([]);
    expect((await patch(owner.cookie, p, { salePrice: "5500" })).status).toBe(200);
    expect(await actions(owner.cookie)).toEqual(["product.price"]);
  });

  it("повторная отправка продажи с тем же client_uuid записи не дублирует", async () => {
    const p = await product(owner.cookie, "5000");
    const registerId = (await (await call(registersGet, "GET", "/api/v1/registers", owner.cookie)).json())[0].id;
    const shiftId = (await (await call(openPost, "POST", "/api/v1/shifts/open", owner.cookie, { registerId, openingCash: "0" })).json()).id as string;
    const body = { clientUuid: randomUUID(), shiftId, items: [{ productId: p, qty: "1", unitPrice: "5000" }], payments: [{ method: "CASH", amount: "5000" }] };
    expect((await call(salesPost, "POST", "/api/v1/sales", owner.cookie, body)).status).toBe(201);
    expect((await call(salesPost, "POST", "/api/v1/sales", owner.cookie, body)).status).toBe(200);
    expect((await actions(owner.cookie)).filter((a) => a === "sale.create")).toHaveLength(1);
  });

  it("неудачная операция записи не оставляет: продажа без открытой смены", async () => {
    const p = await product(owner.cookie, "5000");
    const res = await call(salesPost, "POST", "/api/v1/sales", owner.cookie, {
      clientUuid: randomUUID(),
      shiftId: randomUUID(),
      items: [{ productId: p, qty: "1", unitPrice: "5000" }],
      payments: [{ method: "CASH", amount: "5000" }],
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await actions(owner.cookie)).toEqual([]);
  });
});

describe("журнал действий: кто видит и фильтры", () => {
  it("владелец и администратор читают; кассир, кладовщик и без входа — нет", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    const cashier = await staff(owner.tenantId, "CASHIER");
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await call(auditGet, "GET", "/api/v1/audit", admin.cookie)).status).toBe(200);
    expect((await call(auditGet, "GET", "/api/v1/audit", cashier.cookie)).status).toBe(403);
    expect((await call(auditGet, "GET", "/api/v1/audit", keeper.cookie)).status).toBe(403);
    expect((await call(auditGet, "GET", "/api/v1/audit")).status).toBe(401);
  });

  it("фильтры по сотруднику, действию и дате (Ташкент), страницы по before", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const p = await product(owner.cookie, "5000");
    const registerId = (await (await call(registersGet, "GET", "/api/v1/registers", cashier.cookie)).json())[0].id;
    expect((await call(openPost, "POST", "/api/v1/shifts/open", cashier.cookie, { registerId, openingCash: "0" })).status).toBe(201);
    await patch(owner.cookie, p, { salePrice: "5100" });
    await patch(owner.cookie, p, { salePrice: "5200" });
    await patch(owner.cookie, p, { salePrice: "5300" });

    expect((await journal(owner.cookie, `?userId=${cashier.id}`)).items.map((i) => i.action)).toEqual(["shift.open"]);
    expect((await journal(owner.cookie, "?action=product.price")).items).toHaveLength(3);

    // Пустой день в прошлом и сегодняшний день по Ташкенту.
    expect((await journal(owner.cookie, "?from=2020-01-01&to=2020-01-02")).items).toHaveLength(0);
    const today = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect((await journal(owner.cookie, `?from=${today}&to=${today}`)).items).toHaveLength(4);

    const first = await journal(owner.cookie, "?limit=2");
    expect(first.items).toHaveLength(2);
    expect(first.nextBefore).toBeTruthy();
    const second = await journal(owner.cookie, `?limit=2&before=${encodeURIComponent(first.nextBefore!)}`);
    expect(second.items.length).toBeGreaterThan(0);
    const seen = new Set(first.items.map((i) => i.entityId + i.action + JSON.stringify(i.details)));
    expect(second.items.every((i) => !seen.has(i.entityId + i.action + JSON.stringify(i.details)))).toBe(true);

    expect((await call(auditGet, "GET", "/api/v1/audit?from=bad", owner.cookie)).status).toBe(422);
    expect((await call(auditGet, "GET", "/api/v1/audit?action=nope", owner.cookie)).status).toBe(422);
  });

  it("изоляция: другая организация видит только своё; RLS без контекста пуст", async () => {
    const p = await product(owner.cookie, "5000");
    await patch(owner.cookie, p, { salePrice: "5100" });
    const other = await registerOwner("beta@example.com");
    expect(await actions(other.cookie)).toEqual([]);
    expect(await actions(owner.cookie)).toEqual(["product.price"]);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("журнал только дописывается: pos_app не может изменить и удалить запись", async () => {
    const p = await product(owner.cookie, "5000");
    await patch(owner.cookie, p, { salePrice: "5100" });
    await expect(withTenant(owner.tenantId, (tx) => tx.$executeRaw`UPDATE audit_log SET action = 'x'`)).rejects.toThrow(/permission denied/i);
    await expect(withTenant(owner.tenantId, (tx) => tx.$executeRaw`DELETE FROM audit_log`)).rejects.toThrow(/permission denied/i);
    expect(await actions(owner.cookie)).toEqual(["product.price"]);
  });
});
