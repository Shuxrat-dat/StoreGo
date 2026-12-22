import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as customerGet } from "@/app/api/v1/customers/[id]/route";
import { POST as coinsPost } from "@/app/api/v1/customers/[id]/coins/route";
import { POST as customersPost } from "@/app/api/v1/customers/route";
import { GET as settingsGet, PUT as settingsPut } from "@/app/api/v1/loyalty/settings/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { withTenant } from "@/lib/tenant-context";
import { hashToken } from "@/modules/auth/service";
import { accrualFor, accrualReversalFor, coinsBackFor, floorPercent, maxRedeemCoins, proportional } from "@/modules/loyalty/math";
import { buildSnapshot, renderReportForRole, tashkentDate } from "@/modules/notifications/report";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

type Handler = (r: Request) => Promise<Response>;
const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) => h(req(method, path, cookie, body));

async function registerOwner(login: string, plan = "BUSINESS") {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  await db.query("UPDATE tenants SET plan = $2 WHERE id = $1", [user.tenantId, plan]);
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

async function product(cookie: string, name: string, salePrice: string) {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === "pcs").id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, { name, unitId, salePrice });
  expect(res.status).toBe(201);
  const id = (await res.json()).id as string;
  expect((await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId: id, qty: "1000", unitCost: "1000" }] })).status).toBe(201);
  return id;
}

async function openShift(cookie: string) {
  const reg = (await (await call(registersGet, "GET", "/api/v1/registers", cookie)).json())[0].id;
  const res = await call(openPost, "POST", "/api/v1/shifts/open", cookie, { registerId: reg, openingCash: "0" });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

type Pay = { method: "CASH" | "CARD" | "COINS"; amount: string };
const sell = (cookie: string, shiftId: string, productId: string, qty: string, price: string, payments: Pay[], customerId?: string | null, clientUuid = randomUUID()) =>
  call(salesPost, "POST", "/api/v1/sales", cookie, {
    clientUuid,
    shiftId,
    ...(customerId !== undefined ? { customerId } : {}),
    items: [{ productId, qty, unitPrice: price }],
    payments,
  });

const makeCustomer = async (cookie: string, phone = "901234567") => (await (await call(customersPost, "POST", "/api/v1/customers", cookie, { name: "Ali", phone })).json()).id as string;
const putSettings = (cookie: string, accrualPercent: number, maxRedeemPercent: number, welcomeCoins: number) =>
  call(settingsPut, "PUT", "/api/v1/loyalty/settings", cookie, { accrualPercent, maxRedeemPercent, welcomeCoins });
const adjust = (cookie: string, id: string, amount: number, note = "Test") =>
  coinsPost(req("POST", `/api/v1/customers/${id}/coins`, cookie, { amount, note }), { params: Promise.resolve({ id }) });
const card = async (cookie: string, id: string) => (await customerGet(req("GET", `/api/v1/customers/${id}`, cookie), { params: Promise.resolve({ id }) })).json();
const balance = async (id: string) => (await db.query("SELECT coins_balance FROM customers WHERE id = $1", [id])).rows[0].coins_balance as number;
const ledgerSum = async (id: string) => (await db.query("SELECT coalesce(sum(amount), 0)::int AS s FROM coin_ledger WHERE customer_id = $1", [id])).rows[0].s as number;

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

describe("расчёты монет", () => {
  it("проценты считаются вниз до целого, большие суммы без потери точности", () => {
    expect(floorPercent(10_000, 2)).toBe(200);
    expect(floorPercent(9_999, 2.5)).toBe(249);
    expect(floorPercent(0, 5)).toBe(0);
    expect(accrualFor(1_234_567_890_123, "2.00")).toBe(24_691_357_802);
    expect(maxRedeemCoins(50_000, "30.00")).toBe(15_000);
    expect(proportional(3000, 5000, 10_000)).toBe(1500);
    expect(proportional(0, 1, 2)).toBe(0);
  });

  it("возврат: доля пропорциональна, последний возврат забирает остаток без потерь", () => {
    const base = { saleTotal: 10_000, coinsPaid: 3_001, alreadyCoinsBack: 0 };
    const first = coinsBackFor({ ...base, alreadyRefundedTotal: 0, refundTotal: 5_000 });
    expect(first).toBe(1_500);
    expect(coinsBackFor({ ...base, alreadyCoinsBack: first, alreadyRefundedTotal: 5_000, refundTotal: 5_000 })).toBe(1_501);
    expect(coinsBackFor({ saleTotal: 10_000, coinsPaid: 0, alreadyCoinsBack: 0, alreadyRefundedTotal: 0, refundTotal: 5_000 })).toBe(0);
    const rev = { saleTotal: 10_000, accrued: 333, alreadyReversed: 0 };
    const r1 = accrualReversalFor({ ...rev, alreadyRefundedTotal: 0, refundTotal: 3_000 });
    const r2 = accrualReversalFor({ ...rev, alreadyReversed: r1, alreadyRefundedTotal: 3_000, refundTotal: 7_000 });
    expect(r1 + r2).toBe(333);
  });
});

describe("настройки", () => {
  it("по умолчанию всё выключено; владелец меняет, администратор и кассир — нет, но кассир читает", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const admin = await staff(owner.tenantId, "ADMIN");
    expect(await (await call(settingsGet, "GET", "/api/v1/loyalty/settings", cashier)).json()).toEqual({ accrualPercent: "0.00", maxRedeemPercent: "0.00", welcomeCoins: 0 });
    expect(await (await putSettings(owner.cookie, 2.5, 30, 1000)).json()).toEqual({ accrualPercent: "2.50", maxRedeemPercent: "30.00", welcomeCoins: 1000 });
    expect((await putSettings(admin, 5, 5, 5)).status).toBe(403);
    expect((await putSettings(cashier, 5, 5, 5)).status).toBe(403);
    expect((await putSettings(owner.cookie, 101, 0, 0)).status).toBe(422);
    expect((await putSettings(owner.cookie, 2.555, 0, 0)).status).toBe(422);
    expect((await putSettings(owner.cookie, 1, 1, -1)).status).toBe(422);
  });

  it("на START монеты закрыты: 403 PLAN_FEATURE", async () => {
    const start = await registerOwner("start@example.com", "START");
    const res = await call(settingsGet, "GET", "/api/v1/loyalty/settings", start.cookie);
    expect(res.status).toBe(403);
    expect((await res.json()).error.details.reason).toBe("PLAN_FEATURE");
  });
});

describe("начисление и приветственные", () => {
  it("начисляется процент с чека; приветственные — один раз, при первой покупке", async () => {
    await putSettings(owner.cookie, 2, 50, 1000);
    const c = await makeCustomer(owner.cookie);
    expect(await balance(c)).toBe(0); // при заведении в базу ничего не дают
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const first = await sell(owner.cookie, shiftId, p, "2", "5000", [{ method: "CASH", amount: "10000" }], c);
    expect(first.status).toBe(201);
    expect((await first.json()).loyalty).toEqual({ redeemed: 0, accrued: 200, welcome: 1000, balance: 1200 });
    const second = await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CARD", amount: "5000" }], c);
    expect((await second.json()).loyalty).toEqual({ redeemed: 0, accrued: 100, welcome: 0, balance: 1300 });
    expect(await ledgerSum(c)).toBe(await balance(c));
  });

  it("без клиента монет нет; при выключенных настройках ничего не начисляется", async () => {
    const c = await makeCustomer(owner.cookie);
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    expect((await (await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CASH", amount: "5000" }])).json()).loyalty).toBeNull();
    expect((await (await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CASH", amount: "5000" }], c)).json()).loyalty).toEqual({ redeemed: 0, accrued: 0, welcome: 0, balance: 0 });
    expect((await db.query("SELECT count(*)::int AS n FROM coin_ledger")).rows[0].n).toBe(0);
  });

  it("повтор чека с тем же clientUuid не дублирует монеты и возвращает те же данные", async () => {
    await putSettings(owner.cookie, 10, 0, 0);
    const c = await makeCustomer(owner.cookie);
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const uuid = randomUUID();
    const a = await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CASH", amount: "5000" }], c, uuid);
    const b = await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CASH", amount: "5000" }], c, uuid);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect((await b.json()).loyalty).toMatchObject({ accrued: 500, balance: 500 });
    expect(await balance(c)).toBe(500);
  });
});

describe("оплата монетами", () => {
  async function ready(accrual = 0, maxRedeem = 30, coins = 3000) {
    await putSettings(owner.cookie, accrual, maxRedeem, 0);
    const c = await makeCustomer(owner.cookie);
    if (coins > 0) expect((await adjust(owner.cookie, c, coins, "Start")).status).toBe(200);
    const p = await product(owner.cookie, "Non", "5000");
    return { c, p, shiftId: await openShift(owner.cookie) };
  }

  it("часть чека монетами: списывается с баланса, начисление только с оплаченного деньгами", async () => {
    const { c, p, shiftId } = await ready(10, 30, 3000);
    const res = await sell(owner.cookie, shiftId, p, "2", "5000", [{ method: "CASH", amount: "7000" }, { method: "COINS", amount: "3000" }], c);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.loyalty).toEqual({ redeemed: 3000, accrued: 700, welcome: 0, balance: 700 });
    expect(body.payments).toEqual([
      { method: "CASH", amount: "7000.00" },
      { method: "COINS", amount: "3000.00" },
    ]);
    expect(await balance(c)).toBe(700);
  });

  it("лимит доли чека, баланс, целое число и клиент обязательны; чек при отказе не создаётся", async () => {
    const { c, p, shiftId } = await ready(0, 30, 2000);
    const bad = async (payments: Pay[], customer: string | null | undefined, reason: string) => {
      const res = await sell(owner.cookie, shiftId, p, "2", "5000", payments, customer);
      expect(res.status).toBe(422);
      expect((await res.json()).error.details.reason).toBe(reason);
    };
    await bad([{ method: "CASH", amount: "6500" }, { method: "COINS", amount: "3500" }], c, "COINS_LIMIT"); // больше 30%
    await bad([{ method: "CASH", amount: "7500" }, { method: "COINS", amount: "2500" }], c, "COINS_BALANCE"); // доступно 2000
    await bad([{ method: "CASH", amount: "7000" }, { method: "COINS", amount: "3000" }], undefined, "COINS_INVALID"); // без клиента
    await bad([{ method: "CASH", amount: "7000.50" }, { method: "COINS", amount: "2999.50" }], c, "COINS_INVALID"); // не целое
    expect((await db.query("SELECT count(*)::int AS n FROM sales")).rows[0].n).toBe(0);
    expect(await balance(c)).toBe(2000);
  });

  it("монеты записываются отдельным способом оплаты, не наличными", async () => {
    const { c, p, shiftId } = await ready(0, 30, 3000);
    await sell(owner.cookie, shiftId, p, "2", "5000", [{ method: "CASH", amount: "7000" }, { method: "COINS", amount: "3000" }], c);
    const { rows } = await db.query("SELECT method::text AS m, sum(amount)::int AS s FROM payments GROUP BY method ORDER BY method");
    expect(rows).toEqual([{ m: "CASH", s: 7000 }, { m: "COINS", s: 3000 }]);
  });

  it("два чека одновременно не тратят одни и те же монеты дважды", async () => {
    const { c, p, shiftId } = await ready(0, 100, 5000);
    const pay = (): Pay[] => [{ method: "COINS", amount: "5000" }];
    const results = await Promise.all([sell(owner.cookie, shiftId, p, "1", "5000", pay(), c), sell(owner.cookie, shiftId, p, "1", "5000", pay(), c)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await balance(c)).toBe(0);
    expect(await ledgerSum(c)).toBe(0);
  });
});

describe("возврат", () => {
  const refund = (cookie: string, saleId: string, shiftId: string, saleItemId: string, qty: string, payments: Pay[]) =>
    refundsPost(
      req("POST", `/api/v1/sales/${saleId}/refunds`, cookie, { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId, qty }], payments }),
      { params: Promise.resolve({ id: saleId }) },
    );
  const itemOf = async (saleId: string) =>
    (await (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, owner.cookie), { params: Promise.resolve({ id: saleId }) })).json()).items[0].saleItemId as string;

  it("потраченные монеты возвращаются, начисленные снимаются соразмерно; после полного возврата баланс как был", async () => {
    await putSettings(owner.cookie, 10, 30, 0);
    const c = await makeCustomer(owner.cookie);
    await adjust(owner.cookie, c, 3000, "Start");
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const sold = await sell(owner.cookie, shiftId, p, "2", "5000", [{ method: "CASH", amount: "7000" }, { method: "COINS", amount: "3000" }], c);
    const saleId = (await sold.json()).id as string;
    expect(await balance(c)).toBe(700);
    const item = await itemOf(saleId);

    // Деньгами нужно вернуть 5000 − 1500 монет = 3500: другая сумма отклоняется и подсказывает долю монет.
    const wrong = await refund(owner.cookie, saleId, shiftId, item, "1", [{ method: "CASH", amount: "5000" }]);
    expect(wrong.status).toBe(422);
    expect((await wrong.json()).error.details).toMatchObject({ reason: "PAYMENTS_MISMATCH", coinsBack: 1500 });

    const first = await refund(owner.cookie, saleId, shiftId, item, "1", [{ method: "CASH", amount: "3500" }]);
    expect(first.status).toBe(201);
    // +1500 потраченных, −350 из начисленных 700.
    expect((await first.json()).loyalty).toEqual({ returned: 1500, reversed: 350, balance: 1850 });
    expect(await balance(c)).toBe(1850);

    expect((await refund(owner.cookie, saleId, shiftId, item, "1", [{ method: "CASH", amount: "3500" }])).status).toBe(201);
    expect(await balance(c)).toBe(3000);
    expect(await ledgerSum(c)).toBe(3000);
    const { rows } = await db.query("SELECT method::text AS m, sum(amount)::int AS s FROM refund_payments GROUP BY method ORDER BY method");
    expect(rows).toEqual([{ m: "CASH", s: 7000 }, { m: "COINS", s: 3000 }]);
  });

  it("снятие начисления не уводит баланс в минус", async () => {
    await putSettings(owner.cookie, 10, 0, 0);
    const c = await makeCustomer(owner.cookie);
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const saleId = (await (await sell(owner.cookie, shiftId, p, "2", "5000", [{ method: "CASH", amount: "10000" }], c)).json()).id as string;
    expect(await balance(c)).toBe(1000);
    expect((await adjust(owner.cookie, c, -900, "Spent elsewhere")).status).toBe(200);
    const res = await refund(owner.cookie, saleId, shiftId, await itemOf(saleId), "2", [{ method: "CASH", amount: "10000" }]);
    expect(res.status).toBe(201);
    expect((await res.json()).loyalty).toEqual({ returned: 0, reversed: 100, balance: 0 });
    expect(await balance(c)).toBe(0);
  });

  it("чек без монет и без клиента возвращается как раньше", async () => {
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const saleId = (await (await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CASH", amount: "5000" }])).json()).id as string;
    const res = await refund(owner.cookie, saleId, shiftId, await itemOf(saleId), "1", [{ method: "CASH", amount: "5000" }]);
    expect(res.status).toBe(201);
    expect((await res.json()).loyalty).toBeNull();
  });
});

describe("корректировка, журнал и изоляция", () => {
  it("корректирует только владелец, причина обязательна, в минус нельзя; история видна в карточке", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    const c = await makeCustomer(owner.cookie);
    expect((await adjust(admin, c, 100, "Test")).status).toBe(403);
    expect((await adjust(owner.cookie, c, 100, "")).status).toBe(422);
    expect((await adjust(owner.cookie, c, 0, "Test")).status).toBe(422);
    expect(await (await adjust(owner.cookie, c, 500, "Подарок")).json()).toEqual({ customerId: c, balance: 500 });
    const tooMuch = await adjust(owner.cookie, c, -600, "Test");
    expect(tooMuch.status).toBe(422);
    expect((await tooMuch.json()).error.details).toMatchObject({ reason: "COINS_BALANCE", balance: 500 });
    const view = await card(owner.cookie, c);
    expect(view.coins).toBe(500);
    expect(view.coinHistory[0]).toMatchObject({ type: "ADJUST", amount: 500, note: "Подарок" });
  });

  it("журнал не правится и не удаляется приложением; чужой магазин не меняет монеты", async () => {
    const c = await makeCustomer(owner.cookie);
    await adjust(owner.cookie, c, 100, "Test");
    await expect(prisma.$executeRawUnsafe("UPDATE coin_ledger SET amount = 999")).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe("DELETE FROM coin_ledger")).rejects.toThrow();
    await expect(db.query("UPDATE customers SET coins_balance = -1 WHERE id = $1", [c])).rejects.toThrow(/customers_coins_balance_check/);
    const other = await registerOwner("other@example.com");
    expect((await adjust(other.cookie, c, 100, "Hack")).status).toBe(404);
    expect(await balance(c)).toBe(100);
  });
});

describe("отчёты: оплата монетами", () => {
  const snapshotOf = async () => {
    const { rows } = await db.query("SELECT id, name FROM stores WHERE tenant_id = $1", [owner.tenantId]);
    return withTenant(owner.tenantId, (tx) => buildSnapshot(tx, { storeId: rows[0].id, storeName: rows[0].name, reportDate: tashkentDate(new Date()) }));
  };

  it("выручка = наличные + карта + монеты; возврат уменьшает монеты; строка в тексте отчёта", async () => {
    await putSettings(owner.cookie, 0, 30, 0);
    const c = await makeCustomer(owner.cookie);
    await adjust(owner.cookie, c, 3000, "Start");
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);

    // До монет поля в снимке нет: отчёт выглядит как раньше.
    expect((await snapshotOf()).coins).toBeUndefined();

    const sold = await sell(owner.cookie, shiftId, p, "2", "5000", [{ method: "CASH", amount: "7000" }, { method: "COINS", amount: "3000" }], c);
    const saleId = (await sold.json()).id as string;
    const first = await snapshotOf();
    expect(first).toMatchObject({ revenue: "10000.00", cash: "7000.00", card: "0.00", coins: "3000.00" });
    const text = renderReportForRole({ snapshot: first, role: "OWNER", locale: "ru" })!;
    expect(text).toMatch(/Монетами клиентов: 3\s000/);
    expect(renderReportForRole({ snapshot: first, role: "ADMIN", locale: "uz-Latn" })).toMatch(/Mijozlar tangalari bilan: 3\s000/);
    expect(renderReportForRole({ snapshot: first, role: "OWNER", locale: "ru", types: ["sales"] })).not.toContain("Монетами клиентов");

    // Возврат одной штуки: 1 500 монет вернулось клиенту, 3 500 наличными; выручка 5 000 = 3 500 + 1 500.
    const items = (await (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, owner.cookie), { params: Promise.resolve({ id: saleId }) })).json()).items;
    const refunded = await refundsPost(
      req("POST", `/api/v1/sales/${saleId}/refunds`, owner.cookie, { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId: items[0].saleItemId, qty: "1" }], payments: [{ method: "CASH", amount: "3500" }] }),
      { params: Promise.resolve({ id: saleId }) },
    );
    expect(refunded.status).toBe(201);
    const after = await snapshotOf();
    expect(after).toMatchObject({ revenue: "5000.00", cash: "3500.00", coins: "1500.00" });
    expect(Number(after.cash) + Number(after.card) + Number(after.coins)).toBe(Number(after.revenue));
  });

  it("у магазина без монет в снимке нет поля coins, в тексте нет строки", async () => {
    const p = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, p, "1", "5000", [{ method: "CASH", amount: "5000" }]);
    const snapshot = await snapshotOf();
    expect(snapshot.coins).toBeUndefined();
    expect(renderReportForRole({ snapshot, role: "OWNER", locale: "ru" })).not.toContain("Монетами клиентов");
  });
});
