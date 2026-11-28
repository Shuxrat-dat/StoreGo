import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as stockGet } from "@/app/api/v1/stock/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { PATCH as permissionPatch } from "@/app/api/v1/users/[id]/refund-permission/route";
import { GET as cashiersGet } from "@/app/api/v1/users/refund-permissions/route";
import { prisma } from "@/lib/db";
import { withTenant } from "@/lib/tenant-context";
import { hashToken } from "@/modules/auth/service";
import { buildSnapshot, renderReportForRole, tashkentDate } from "@/modules/notifications/report";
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

async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query(
    "INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
    [rows[0].id, tenantId, hashToken(token)],
  );
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

async function product(cookie: string, name: string, salePrice: string, unitCode: "pcs" | "kg" = "pcs") {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === unitCode).id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, { name, unitId, salePrice, isWeighed: unitCode === "kg" });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

async function receive(cookie: string, productId: string, qty: string, unitCost: string) {
  const res = await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId, qty, unitCost }] });
  expect(res.status).toBe(201);
}

async function extraRegister(tenantId: string, name: string): Promise<string> {
  const { rows } = await db.query(
    `INSERT INTO registers (tenant_id, store_id, name, updated_at)
     SELECT tenant_id, id, $2, now() FROM stores WHERE tenant_id = $1 RETURNING id`,
    [tenantId, name],
  );
  return rows[0].id;
}

async function openShift(cookie: string, registerId?: string, openingCash = "0") {
  const id = registerId ?? (await (await call(registersGet, "GET", "/api/v1/registers", cookie)).json())[0].id;
  const res = await call(openPost, "POST", "/api/v1/shifts/open", cookie, { registerId: id, openingCash });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

const closeShift = (cookie: string, id: string, countedCash: string) =>
  closePost(req("POST", `/api/v1/shifts/${id}/close`, cookie, { countedCash }), { params: Promise.resolve({ id }) });

async function sellOne(cookie: string, shiftId: string, productId: string, qty: string, unitPrice: string, payments: Pay[]) {
  const res = await call(salesPost, "POST", "/api/v1/sales", cookie, {
    clientUuid: randomUUID(),
    shiftId,
    items: [{ productId, qty, unitPrice }],
    payments,
  });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

const refundsOf = async (cookie: string, saleId: string) =>
  (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, cookie), { params: Promise.resolve({ id: saleId }) })).json();

const saleItemOf = async (cookie: string, saleId: string, productId: string) =>
  (await refundsOf(cookie, saleId)).items.find((i: { productId: string }) => i.productId === productId).saleItemId as string;

const refund = (cookie: string, saleId: string, body: Record<string, unknown>) =>
  refundsPost(req("POST", `/api/v1/sales/${saleId}/refunds`, cookie, body), { params: Promise.resolve({ id: saleId }) });

const body = (shiftId: string, saleItemId: string, qty: string, payments: Pay[]) => ({
  clientUuid: randomUUID(),
  shiftId,
  reason: "Brak",
  items: [{ saleItemId, qty }],
  payments,
});

const qtyOf = async (cookie: string, productId: string) =>
  ((await (await call(stockGet, "GET", "/api/v1/stock", cookie)).json()).items as { productId: string; qty: string }[]).find(
    (s) => s.productId === productId,
  )!.qty;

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

async function setup(qty = "3", price = "5000", payments?: Pay[]) {
  const p = await product(owner.cookie, "Sut", price);
  await receive(owner.cookie, p, "20", "3000");
  const shiftId = await openShift(owner.cookie, undefined, "100000");
  const total = String(Number(qty) * Number(price));
  const saleId = await sellOne(owner.cookie, shiftId, p, qty, price, payments ?? [{ method: "CASH", amount: total }]);
  return { p, shiftId, saleId, itemId: await saleItemOf(owner.cookie, saleId, p) };
}

const cash = (amount: string): Pay[] => [{ method: "CASH", amount }];

describe("возврат: количество и суммы", () => {
  it("частичный и полный возврат, остаток на складе, документ НЕ ФИСКАЛЬНЫЙ", async () => {
    const { p, shiftId, saleId, itemId } = await setup();
    expect(await qtyOf(owner.cookie, p)).toBe("17.000");
    const r1 = await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")));
    expect(r1.status).toBe(201);
    expect(await r1.json()).toMatchObject({ number: 1, total: "5000.00", fiscalStatus: "NOT_FISCAL" });
    expect(await qtyOf(owner.cookie, p)).toBe("18.000");
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "2", cash("10000")))).status).toBe(201);
    expect(await qtyOf(owner.cookie, p)).toBe("20.000");
    const list = await refundsOf(owner.cookie, saleId);
    expect(list.items[0]).toMatchObject({ refundedQty: "3.000", remainingQty: "0.000" });
    expect(list.refunds).toHaveLength(2);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))).status).toBe(422);
  });

  it("дробное количество: остаток суммы без потери", async () => {
    const p = await product(owner.cookie, "Banan", "8500", "kg");
    await receive(owner.cookie, p, "10", "5000");
    const shiftId = await openShift(owner.cookie);
    const saleId = await sellOne(owner.cookie, shiftId, p, "0.333", "8500", cash("2831"));
    const itemId = await saleItemOf(owner.cookie, saleId, p);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "0.200", cash("1700")))).status).toBe(201);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "0.133", cash("1131")))).status).toBe(201);
    const { rows } = await db.query("SELECT sum(line_total)::text AS s FROM refund_items");
    expect(rows[0].s).toBe("2831.00");
  });

  it("отклоняет чужую позицию, нулевое и дробное для штучного, неверную сумму, чужой чек", async () => {
    const { shiftId, saleId, itemId } = await setup();
    expect((await refund(owner.cookie, saleId, body(shiftId, randomUUID(), "1", cash("5000")))).status).toBe(422);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "0", cash("5000")))).status).toBe(422);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "0.5", cash("2500")))).status).toBe(422);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("4000")))).status).toBe(422);
    expect((await refund(owner.cookie, randomUUID(), body(shiftId, itemId, "1", cash("5000")))).status).toBe(404);
  });

  it("возврат по способам оплаты ограничен оплаченным", async () => {
    const { shiftId, saleId, itemId } = await setup("3", "5000", [
      { method: "CASH", amount: "5000" },
      { method: "CARD", amount: "10000" },
    ]);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "2", cash("10000")))).status).toBe(422);
    const ok = await refund(owner.cookie, saleId, body(shiftId, itemId, "2", [{ method: "CARD", amount: "10000" }]));
    expect(ok.status).toBe(201);
    expect((await ok.json()).payments).toEqual([{ method: "CARD", amount: "10000.00", manual: true }]);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "1", [{ method: "CARD", amount: "5000" }]))).status).toBe(422);
  });
});

describe("возврат и касса", () => {
  it("наличный возврат уменьшает ожидаемую сумму, карточный — нет", async () => {
    const { shiftId, saleId, itemId } = await setup("3", "5000", [
      { method: "CASH", amount: "5000" },
      { method: "CARD", amount: "10000" },
    ]);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))).status).toBe(201);
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "1", [{ method: "CARD", amount: "5000" }]))).status).toBe(201);
    const res = await closeShift(owner.cookie, shiftId, "100000");
    expect(res.status).toBe(200);
    // 100000 открытие + 5000 нал. продажа − 5000 нал. возврат
    expect((await res.json()).expectedCash).toBe("100000.00");
  });

  it("возврат только в своей открытой смене", async () => {
    const { shiftId, saleId, itemId } = await setup();
    const cashier = await staff(owner.tenantId, "CASHIER");
    await db.query("UPDATE users SET refund_allowed = true WHERE id = $1", [cashier.id]);
    const reg2 = await extraRegister(owner.tenantId, "Kassa 2");
    expect((await refund(cashier.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))).status).toBe(422);
    const own = await openShift(cashier.cookie, reg2);
    expect((await refund(cashier.cookie, saleId, body(own, itemId, "1", cash("5000")))).status).toBe(201);
    await closeShift(owner.cookie, shiftId, "100000");
    expect((await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))).status).toBe(422);
  });
});

describe("возврат: права", () => {
  it("владелец и администратор могут, кассир и кладовщик по умолчанию нет", async () => {
    const { shiftId, saleId, itemId } = await setup("6", "5000");
    const admin = await staff(owner.tenantId, "ADMIN");
    const cashier = await staff(owner.tenantId, "CASHIER");
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    const reg2 = await extraRegister(owner.tenantId, "K2");
    const adminShift = await openShift(admin.cookie, reg2);
    expect((await refund(admin.cookie, saleId, body(adminShift, itemId, "1", cash("5000")))).status).toBe(201);
    expect((await refund(cashier.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))).status).toBe(403);
    expect((await refund(keeper.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))).status).toBe(403);
  });

  it("владелец выдаёт и отзывает разрешение кассиру; администратор выдать не может", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const admin = await staff(owner.tenantId, "ADMIN");
    const patch = (cookie: string, id: string, allowed: boolean) =>
      permissionPatch(req("PATCH", `/api/v1/users/${id}/refund-permission`, cookie, { allowed }), { params: Promise.resolve({ id }) });
    expect((await patch(admin.cookie, cashier.id, true)).status).toBe(403);
    expect((await patch(owner.cookie, cashier.id, true)).status).toBe(200);
    expect((await patch(owner.cookie, admin.id, true)).status).toBe(422);
    expect((await patch(owner.cookie, randomUUID(), true)).status).toBe(404);
    expect((await patch(owner.cookie, cashier.id, false)).status).toBe(200);
  });
});

describe("возврат: повторы и параллельность", () => {
  it("повтор clientUuid возвращает тот же документ (200), чужой — 409", async () => {
    const { shiftId, saleId, itemId } = await setup("3", "5000");
    const b = body(shiftId, itemId, "1", cash("5000"));
    const first = await refund(owner.cookie, saleId, b);
    expect(first.status).toBe(201);
    const again = await refund(owner.cookie, saleId, b);
    expect(again.status).toBe(200);
    expect((await again.json()).id).toBe((await first.json()).id);
    const admin = await staff(owner.tenantId, "ADMIN");
    expect((await refund(admin.cookie, saleId, b)).status).toBe(409);
    const { rows } = await db.query("SELECT count(*)::int AS c FROM refunds");
    expect(rows[0].c).toBe(1);
  });

  it("5 параллельных запросов с одним clientUuid дают один возврат", async () => {
    const { shiftId, saleId, itemId } = await setup("3", "5000");
    const b = body(shiftId, itemId, "1", cash("5000"));
    const res = await Promise.all(Array.from({ length: 5 }, () => refund(owner.cookie, saleId, b)));
    expect(res.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    const { rows } = await db.query("SELECT count(*)::int AS c FROM refunds");
    expect(rows[0].c).toBe(1);
  });

  it("10 параллельных возвратов по 1 шт. из 3 проводят ровно 3", async () => {
    const { p, shiftId, saleId, itemId } = await setup("3", "5000");
    const res = await Promise.all(
      Array.from({ length: 10 }, () => refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")))),
    );
    expect(res.filter((r) => r.status === 201)).toHaveLength(3);
    expect(res.filter((r) => r.status === 422)).toHaveLength(7);
    expect(await qtyOf(owner.cookie, p)).toBe("20.000");
  });
});

describe("возврат: неизменяемость и склад", () => {
  it("триггер БД не даёт вернуть больше проданного даже прямым INSERT", async () => {
    const { shiftId, saleId, itemId, p } = await setup("3", "5000");
    await refund(owner.cookie, saleId, body(shiftId, itemId, "2", cash("10000")));
    const { rows } = await db.query("SELECT id, tenant_id FROM refunds LIMIT 1");
    await expect(
      db.query(
        `INSERT INTO refund_items (tenant_id, refund_id, sale_item_id, product_id, qty, unit_price, cost_at_sale, line_total)
         VALUES ($1, $2, $3, $4, 2, 5000, 3000, 10000)`,
        [rows[0].tenant_id, rows[0].id, itemId, p],
      ),
    ).rejects.toThrow(/REFUND_EXCEEDS_SOLD/);
  });

  it("роль приложения не может менять и удалять документы возврата", async () => {
    const { rows } = await db.query(
      `SELECT bool_or(has_table_privilege('pos_app', t, 'UPDATE')) AS u, bool_or(has_table_privilege('pos_app', t, 'DELETE')) AS d
       FROM unnest(ARRAY['refunds','refund_items','refund_payments']) AS t`,
    );
    expect(rows[0]).toEqual({ u: false, d: false });
  });

  it("товар возвращается на склад по себестоимости продажи", async () => {
    const { shiftId, saleId, itemId } = await setup("3", "5000");
    await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")));
    const mv = await db.query("SELECT type::text AS t, unit_cost::text AS c FROM stock_movements WHERE ref_type = 'refund'");
    expect(mv.rows).toEqual([{ t: "RETURN", c: "3000.00" }]);
  });
});

describe("возврат в ежедневном отчёте", () => {
  it("выручка и наличные уменьшены на возвраты, отчёт показывает строку возвратов", async () => {
    const { shiftId, saleId, itemId } = await setup("3", "5000");
    await refund(owner.cookie, saleId, body(shiftId, itemId, "1", cash("5000")));
    const { rows } = await db.query("SELECT id, name FROM stores WHERE tenant_id = $1", [owner.tenantId]);
    const snapshot = await withTenant(owner.tenantId, (tx) =>
      buildSnapshot(tx, { storeId: rows[0].id, storeName: rows[0].name, reportDate: tashkentDate(new Date()) }),
    );
    expect(snapshot).toMatchObject({ salesCount: 1, revenue: "10000.00", cash: "10000.00", card: "0.00", refundsCount: 1, refundsTotal: "5000.00" });
    expect(renderReportForRole({ snapshot, role: "OWNER", locale: "ru" })).toContain("Возвраты: 1");
    // Себестоимости и закупочных цен в снимке нет (прибыль в нём допустима и показывается только владельцу).
    expect(JSON.stringify(snapshot)).not.toMatch(/cost|avg/i);
  });
});

describe("список кассиров для выдачи разрешения", () => {
  const list = (cookie: string) => cashiersGet(req("GET", "/api/v1/users/refund-permissions", cookie));

  it("видит только владелец; администратор, кассир и кладовщик получают 403", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    const cashier = await staff(owner.tenantId, "CASHIER");
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await list(owner.cookie)).status).toBe(200);
    expect((await list(admin.cookie)).status).toBe(403);
    expect((await list(cashier.cookie)).status).toBe(403);
    expect((await list(keeper.cookie)).status).toBe(403);
    expect((await list("")).status).toBe(401);
  });

  it("только кассиры своего магазина; флаг меняется после PATCH", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    await staff(owner.tenantId, "ADMIN");
    const other = await registerOwner("other@example.com");
    await staff(other.tenantId, "CASHIER");
    const before = await (await list(owner.cookie)).json();
    expect(before.items).toEqual([{ userId: cashier.id, fullName: "CASHIER", login: expect.any(String), refundAllowed: false, priceOverrideAllowed: false, debtAllowed: false }]);
    const patch = await permissionPatch(
      req("PATCH", `/api/v1/users/${cashier.id}/refund-permission`, owner.cookie, { allowed: true }),
      { params: Promise.resolve({ id: cashier.id }) },
    );
    expect(patch.status).toBe(200);
    const after = await (await list(owner.cookie)).json();
    expect(after.items[0].refundAllowed).toBe(true);
    // чужой магазин видит только своих кассиров
    const otherList = await (await list(other.cookie)).json();
    expect(otherList.items).toHaveLength(1);
    expect(otherList.items[0].userId).not.toBe(cashier.id);
  });
});
