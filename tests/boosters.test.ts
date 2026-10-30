import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as customersPost } from "@/app/api/v1/customers/route";
import { PATCH as boosterPatch } from "@/app/api/v1/loyalty/boosters/[id]/route";
import { GET as boostersGet, POST as boostersPost } from "@/app/api/v1/loyalty/boosters/route";
import { PUT as settingsPut } from "@/app/api/v1/loyalty/settings/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { tashkentToday } from "@/modules/loyalty/boosters";
import { accrualForLines } from "@/modules/loyalty/math";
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

async function staff(tenantId: string, role: "ADMIN" | "CASHIER") {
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

// Дата по Ташкенту со сдвигом в днях от сегодня.
const day = (shift: number) => tashkentToday(new Date(Date.now() + shift * 86_400_000));

const booster = (cookie: string, body: Record<string, unknown>) =>
  call(boostersPost, "POST", "/api/v1/loyalty/boosters", cookie, { title: "Акция", multiplier: 2, startsOn: day(-1), endsOn: day(1), productIds: [], ...body });
const patch = (cookie: string, id: string, body: Record<string, unknown>) => boosterPatch(req("PATCH", `/api/v1/loyalty/boosters/${id}`, cookie, body), { params: Promise.resolve({ id }) });

type Pay = { method: "CASH" | "CARD" | "COINS"; amount: string };
const sell = (cookie: string, shiftId: string, customerId: string, items: { productId: string; qty: string; price: string }[], payments: Pay[]) =>
  call(salesPost, "POST", "/api/v1/sales", cookie, {
    clientUuid: randomUUID(),
    shiftId,
    customerId,
    items: items.map((i) => ({ productId: i.productId, qty: i.qty, unitPrice: i.price })),
    payments,
  });

let owner: { cookie: string; tenantId: string };
let bread: string; // Non, 5000
let milk: string; // Sut, 15000

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});
beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  owner = await registerOwner("owner@example.com");
  bread = await product(owner.cookie, "Non", "5000");
  milk = await product(owner.cookie, "Sut", "15000");
});
afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

describe("расчёт начисления по строкам", () => {
  it("без ускорителей совпадает с процентом от суммы, оплаченной деньгами", () => {
    const lines = [{ lineTotal: 10_000, multiplierTenths: 10 }, { lineTotal: 15_000, multiplierTenths: 10 }];
    expect(accrualForLines({ lines, moneyPaid: 25_000, accrualPercent: "10.00" })).toBe(2_500);
    expect(accrualForLines({ lines, moneyPaid: 20_000, accrualPercent: "10.00" })).toBe(2_000);
  });

  it("множитель только на своей строке; монеты уменьшают начисление пропорционально", () => {
    const lines = [{ lineTotal: 10_000, multiplierTenths: 10 }, { lineTotal: 15_000, multiplierTenths: 20 }];
    expect(accrualForLines({ lines, moneyPaid: 25_000, accrualPercent: "10.00" })).toBe(4_000);
    expect(accrualForLines({ lines, moneyPaid: 20_000, accrualPercent: "10.00" })).toBe(3_200);
    expect(accrualForLines({ lines: [{ lineTotal: 1_000, multiplierTenths: 15 }], moneyPaid: 1_000, accrualPercent: "1.00" })).toBe(15);
    expect(accrualForLines({ lines, moneyPaid: 0, accrualPercent: "10.00" })).toBe(0);
    expect(accrualForLines({ lines: [], moneyPaid: 100, accrualPercent: "10.00" })).toBe(0);
  });
});

describe("ускорители: создание, список, правка", () => {
  it("владелец создаёт и видит все со статусом; кассир видит только действующие; администратор и кассир не создают", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const admin = await staff(owner.tenantId, "ADMIN");
    const made = await booster(owner.cookie, { title: "Молочная неделя", multiplier: 2.5, productIds: [milk] });
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({ title: "Молочная неделя", multiplier: "2.5", status: "ACTIVE", isActive: true, products: [{ name: "Sut" }] });
    await booster(owner.cookie, { title: "Будущая", startsOn: day(5), endsOn: day(8), productIds: [bread] });
    await booster(owner.cookie, { title: "Прошлая", startsOn: day(-9), endsOn: day(-5), productIds: [bread] });
    await booster(owner.cookie, { title: "Выключена", isActive: false, productIds: [bread] });

    const all = (await (await call(boostersGet, "GET", "/api/v1/loyalty/boosters?all=1", admin)).json()).items as { title: string; status: string }[];
    expect(Object.fromEntries(all.map((b) => [b.title, b.status]))).toEqual({ "Молочная неделя": "ACTIVE", "Будущая": "SCHEDULED", "Прошлая": "EXPIRED", "Выключена": "OFF" });
    const forPos = (await (await call(boostersGet, "GET", "/api/v1/loyalty/boosters", cashier)).json()).items as { title: string }[];
    expect(forPos.map((b) => b.title)).toEqual(["Молочная неделя"]);
    expect((await call(boostersGet, "GET", "/api/v1/loyalty/boosters?all=1", cashier)).status).toBe(403);
    expect((await booster(admin, { productIds: [bread] })).status).toBe(403);
    expect((await booster(cashier, { productIds: [bread] })).status).toBe(403);
    expect((await call(boostersGet, "GET", "/api/v1/loyalty/boosters", "")).status).toBe(401);
  });

  it("проверка полей: множитель 1,1–10 с одним знаком, даты, товары, чужой товар", async () => {
    const other = await registerOwner("other@example.com");
    const foreign = await product(other.cookie, "Чужой", "1000");
    const bad = async (over: Record<string, unknown>) => expect((await booster(owner.cookie, { productIds: [milk], ...over })).status).toBe(422);
    await bad({ multiplier: 1 });
    await bad({ multiplier: 10.5 });
    await bad({ multiplier: 2.55 });
    await bad({ title: "" });
    await bad({ startsOn: day(2), endsOn: day(1) });
    await bad({ startsOn: "2026-02-30" });
    await bad({ startsOn: "30.10.2026" });
    await bad({ productIds: [] });
    await bad({ productIds: [milk, milk] });
    await bad({ productIds: [foreign] });
    await bad({ productIds: [randomUUID()] });
    expect((await booster(owner.cookie, { productIds: [milk], multiplier: 1.1 })).status).toBe(201);
    expect((await booster(owner.cookie, { productIds: [milk], multiplier: 10 })).status).toBe(201);
  });

  it("правка: товары заменяются, выключение, даты; пустая правка, чужой и неизвестный ускоритель", async () => {
    const other = await registerOwner("other@example.com");
    const made = await (await booster(owner.cookie, { productIds: [milk] })).json();
    expect(await (await patch(owner.cookie, made.id, { productIds: [bread], title: "Хлебная" })).json()).toMatchObject({ title: "Хлебная", products: [{ name: "Non" }] });
    expect((await (await patch(owner.cookie, made.id, { isActive: false })).json()).status).toBe("OFF");
    expect((await (await patch(owner.cookie, made.id, { isActive: true, startsOn: day(3), endsOn: day(4) })).json()).status).toBe("SCHEDULED");
    expect((await patch(owner.cookie, made.id, { endsOn: day(-9) })).status).toBe(422); // конец раньше начала
    expect((await patch(owner.cookie, made.id, {})).status).toBe(422);
    expect((await patch(other.cookie, made.id, { title: "Hack" })).status).toBe(404);
    expect((await patch(owner.cookie, randomUUID(), { title: "X" })).status).toBe(404);
  });

  it("на START ускорители закрыты: 403 PLAN_FEATURE", async () => {
    const start = await registerOwner("start@example.com", "START");
    const res = await call(boostersGet, "GET", "/api/v1/loyalty/boosters", start.cookie);
    expect(res.status).toBe(403);
    expect((await res.json()).error.details.reason).toBe("PLAN_FEATURE");
  });
});

describe("ускорители в начислении", () => {
  async function ready(coins = 0) {
    expect((await call(settingsPut, "PUT", "/api/v1/loyalty/settings", owner.cookie, { accrualPercent: 10, maxRedeemPercent: 50, welcomeCoins: 0 })).status).toBe(200);
    const customer = (await (await call(customersPost, "POST", "/api/v1/customers", owner.cookie, { name: "Ali", phone: "901234567" })).json()).id as string;
    if (coins > 0) await db.query("UPDATE customers SET coins_balance = $2 WHERE id = $1", [customer, coins]);
    return { customer, shiftId: await openShift(owner.cookie) };
  }
  const basket = () => [{ productId: bread, qty: "2", price: "5000" }, { productId: milk, qty: "1", price: "15000" }];
  const cash = (amount: string): Pay[] => [{ method: "CASH", amount }];
  const accruedOf = async (res: Response) => (await res.json()).loyalty.accrued as number;

  it("×2 на молоко: к 10% с хлеба добавляется 20% с молока; в истории пометка", async () => {
    const { customer, shiftId } = await ready();
    await booster(owner.cookie, { title: "Молочная неделя", multiplier: 2, productIds: [milk] });
    const res = await sell(owner.cookie, shiftId, customer, basket(), cash("25000"));
    expect(res.status).toBe(201);
    expect(await accruedOf(res)).toBe(4_000);
    const { rows } = await db.query("SELECT amount, note FROM coin_ledger WHERE type = 'ACCRUAL'");
    expect(rows).toEqual([{ amount: 4000, note: "×2 Молочная неделя" }]);
  });

  it("не действуют: выключенный, будущий, истёкший ускорители и ускоритель на другой товар — начисление базовое", async () => {
    const { customer, shiftId } = await ready();
    await booster(owner.cookie, { isActive: false, productIds: [milk] });
    await booster(owner.cookie, { startsOn: day(2), endsOn: day(3), productIds: [milk] });
    await booster(owner.cookie, { startsOn: day(-5), endsOn: day(-2), productIds: [milk] });
    await booster(owner.cookie, { productIds: [bread] }); // действует, но на хлеб
    const without = await sell(owner.cookie, shiftId, customer, [{ productId: milk, qty: "1", price: "15000" }], cash("15000"));
    expect(await accruedOf(without)).toBe(1_500);
    const withBread = await sell(owner.cookie, shiftId, customer, [{ productId: bread, qty: "1", price: "5000" }], cash("5000"));
    expect(await accruedOf(withBread)).toBe(1_000); // 10% × 2 на 5000 вместо 500
    const note = (await db.query("SELECT note FROM coin_ledger WHERE type = 'ACCRUAL' ORDER BY created_at DESC LIMIT 1")).rows[0].note;
    expect(note).toBe("×2 Акция");
  });

  it("границы дат включительно; два ускорителя на товар — берётся выгоднейший, они не перемножаются", async () => {
    const { customer, shiftId } = await ready();
    await booster(owner.cookie, { title: "Сегодня", multiplier: 2, startsOn: day(0), endsOn: day(0), productIds: [milk] });
    await booster(owner.cookie, { title: "Тройная", multiplier: 3, startsOn: day(0), endsOn: day(2), productIds: [milk] });
    await booster(owner.cookie, { title: "Полуторная", multiplier: 1.5, productIds: [milk] });
    const res = await sell(owner.cookie, shiftId, customer, [{ productId: milk, qty: "1", price: "15000" }], cash("15000"));
    expect(await accruedOf(res)).toBe(4_500); // ×3, а не ×9 и не ×6
    expect((await db.query("SELECT note FROM coin_ledger WHERE type = 'ACCRUAL'")).rows[0].note).toBe("×3 Тройная");
  });

  it("часть чека монетами уменьшает начисление пропорционально, приветственные ускоритель не меняет", async () => {
    const { customer, shiftId } = await ready(5_000);
    await call(settingsPut, "PUT", "/api/v1/loyalty/settings", owner.cookie, { accrualPercent: 10, maxRedeemPercent: 50, welcomeCoins: 1_000 });
    await booster(owner.cookie, { multiplier: 2, productIds: [milk] });
    const res = await sell(owner.cookie, shiftId, customer, basket(), [{ method: "CASH", amount: "20000" }, { method: "COINS", amount: "5000" }]);
    expect(res.status).toBe(201);
    expect((await res.json()).loyalty).toEqual({ redeemed: 5_000, accrued: 3_200, welcome: 1_000, balance: 4_200 });
  });

  it("без ускорителей начисление прежнее; баланс клиента равен сумме журнала", async () => {
    const { customer, shiftId } = await ready();
    const res = await sell(owner.cookie, shiftId, customer, basket(), cash("25000"));
    expect(await accruedOf(res)).toBe(2_500);
    const balance = (await db.query("SELECT coins_balance FROM customers WHERE id = $1", [customer])).rows[0].coins_balance;
    const ledger = (await db.query("SELECT coalesce(sum(amount), 0)::int AS s FROM coin_ledger WHERE customer_id = $1", [customer])).rows[0].s;
    expect(balance).toBe(ledger);
    expect((await db.query("SELECT note FROM coin_ledger WHERE type = 'ACCRUAL'")).rows[0].note).toBeNull();
  });
});
