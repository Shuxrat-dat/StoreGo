import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as reportProductsGet } from "@/app/api/v1/reports/products/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { PATCH as pricePermissionPatch } from "@/app/api/v1/users/[id]/price-permission/route";
import { addToCart, setLinePrice } from "@/components/kassa/cart";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { renderEvent } from "@/modules/notifications/events";
import { getTestUrls } from "./test-env.cjs";

// Ручная цена на кассе (G3, D90).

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

async function staff(tenantId: string, role: "ADMIN" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role === "CASHIER" ? "Кассир Аня" : "Админ", role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

async function openShift(cookie: string, registerIndex = 0) {
  const registerId = (await (await registersGet(req("GET", "/api/v1/registers", cookie))).json())[registerIndex].id;
  const res = await openPost(req("POST", "/api/v1/shifts/open", cookie, { registerId, openingCash: "0" }));
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

type Item = { productId: string; qty: string; unitPrice: string; manualPrice?: boolean };
const sell = (cookie: string, shiftId: string, items: Item[], total: string, clientUuid = randomUUID()) =>
  salesPost(req("POST", "/api/v1/sales", cookie, { clientUuid, shiftId, items, payments: [{ method: "CASH", amount: total }] }));
const grantPrice = (userId: string, allowed: boolean, cookie = owner.cookie) =>
  pricePermissionPatch(req("PATCH", `/api/v1/users/${userId}/price-permission`, cookie, { allowed }), { params: Promise.resolve({ id: userId }) });

let owner: Awaited<ReturnType<typeof registerOwner>>;
let juice: string;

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
  const pcs = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [owner.tenantId])).rows[0].id;
  juice = (await (await productsPost(req("POST", "/api/v1/products", owner.cookie, { name: "Сок", unitId: pcs, salePrice: "5000" }))).json()).id;
  expect((await purchasesPost(req("POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: juice, qty: "10", unitCost: "3000" }] }))).status).toBe(201);
});

describe("ручная цена в чеке", () => {
  it("владелец продаёт по своей цене: в чеке обе цены, журнал, прибыль от фактической цены", async () => {
    const shiftId = await openShift(owner.cookie);
    const res = await sell(owner.cookie, shiftId, [{ productId: juice, qty: "2", unitPrice: "4000", manualPrice: true }], "8000");
    expect(res.status).toBe(201);
    const receipt = await res.json();
    expect(receipt.items[0]).toMatchObject({ unitPrice: "4000.00", catalogPrice: "5000.00", lineTotal: "8000.00" });
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'sale.price_override'");
    expect(log.rows).toEqual([{ details: { number: 1, name: "Сок", from: "5000.00", to: "4000.00" } }]);
    const report = await (await reportProductsGet(req("GET", "/api/v1/reports/products", owner.cookie))).json();
    expect(report.items[0]).toMatchObject({ revenue: "8000.00", cost: "6000.00", profit: "2000.00" });
  });

  it("цену можно и поднять; цена 0 — 422; та же цена — без пометки и записи в журнал", async () => {
    const shiftId = await openShift(owner.cookie);
    const up = await (await sell(owner.cookie, shiftId, [{ productId: juice, qty: "1", unitPrice: "6000", manualPrice: true }], "6000")).json();
    expect(up.items[0]).toMatchObject({ unitPrice: "6000.00", catalogPrice: "5000.00" });
    const zero = await sell(owner.cookie, shiftId, [{ productId: juice, qty: "1", unitPrice: "0", manualPrice: true }], "0");
    expect((await zero.json()).error.details.reason).toBe("PRICE_INVALID");
    const same = await (await sell(owner.cookie, shiftId, [{ productId: juice, qty: "1", unitPrice: "5000", manualPrice: true }], "5000")).json();
    expect(same.items[0].catalogPrice).toBeNull();
    expect((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'sale.price_override'")).rows[0].n).toBe(1);
  });

  it("без признака ручной цены другая цена по-прежнему отклоняется", async () => {
    const shiftId = await openShift(owner.cookie);
    expect((await sell(owner.cookie, shiftId, [{ productId: juice, qty: "1", unitPrice: "4000" }], "4000")).status).toBe(422);
  });

  it("кассир без разрешения — 403; владелец разрешает — продаёт; отзывает — снова 403", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const shiftId = await openShift(cashier.cookie);
    const items = [{ productId: juice, qty: "1", unitPrice: "4500", manualPrice: true }];
    expect((await sell(cashier.cookie, shiftId, items, "4500")).status).toBe(403);
    expect(await (await grantPrice(cashier.id, true)).json()).toEqual({ userId: cashier.id, priceOverrideAllowed: true });
    expect((await sell(cashier.cookie, shiftId, items, "4500")).status).toBe(201);
    await grantPrice(cashier.id, false);
    expect((await sell(cashier.cookie, shiftId, items, "4500")).status).toBe(403);
  });

  it("разрешение выдаёт только владелец и только кассиру своего магазина", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await grantPrice(cashier.id, true, admin.cookie)).status).toBe(403);
    expect((await grantPrice(admin.id, true)).status).toBe(422);
    const other = await registerOwner("beta@example.com");
    expect((await grantPrice(cashier.id, true, other.cookie)).status).toBe(404);
  });

  it("повтор того же чека не пишет журнал второй раз; возврат — по фактической цене", async () => {
    const shiftId = await openShift(owner.cookie);
    const clientUuid = randomUUID();
    const items = [{ productId: juice, qty: "2", unitPrice: "4000", manualPrice: true }];
    const sale = await (await sell(owner.cookie, shiftId, items, "8000", clientUuid)).json();
    expect((await sell(owner.cookie, shiftId, items, "8000", clientUuid)).status).toBe(200);
    expect((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'sale.price_override'")).rows[0].n).toBe(1);
    const lines = await (await refundsGet(req("GET", `/api/v1/sales/${sale.id}/refunds`, owner.cookie), { params: Promise.resolve({ id: sale.id }) })).json();
    const refund = await refundsPost(
      req("POST", `/api/v1/sales/${sale.id}/refunds`, owner.cookie, { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId: lines.items[0].saleItemId, qty: "1" }], payments: [{ method: "CASH", amount: "4000" }] }),
      { params: Promise.resolve({ id: sale.id }) },
    );
    expect(refund.status).toBe(201);
    expect((await refund.json()).total).toBe("4000.00");
  });
});

describe("уведомление и корзина", () => {
  it("уведомление «ручная цена» — владельцу и администратору, кладовщику нет", () => {
    const snapshot = { version: 1 as const, event: "manual_price" as const, number: 7, name: "Сок", from: "5000.00", to: "4000.00", cashier: "Аня", storeName: "Store", at: new Date("2026-12-01T10:00:00Z").toISOString() };
    const text = renderEvent({ snapshot, role: "OWNER", locale: "ru" });
    expect(text).toContain("чеке №7");
    expect(text).toContain("Кассир: Аня");
    expect(renderEvent({ snapshot, role: "STOREKEEPER", locale: "ru" })).toBeNull();
  });

  it("ручная цена строки корзины ставится и снимается", () => {
    const cart = setLinePrice(addToCart([], "a"), "a", "4000.00");
    expect(cart).toEqual([{ productId: "a", qtyMilli: 1000, price: "4000.00" }]);
    expect(setLinePrice(cart, "a", null)).toEqual([{ productId: "a", qtyMilli: 1000 }]);
  });
});
