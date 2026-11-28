import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as supplierDebtGet } from "@/app/api/v1/suppliers/[id]/debt/route";
import { POST as paymentsPost } from "@/app/api/v1/suppliers/[id]/payments/route";
import { GET as debtsGet } from "@/app/api/v1/suppliers/debts/route";
import { POST as suppliersPost } from "@/app/api/v1/suppliers/route";
import { prisma } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { hashToken } from "@/modules/auth/service";
import { renderMorningForRole } from "@/modules/notifications/morning";
import { allocatePayments } from "@/modules/purchasing/supplier-debt";
import { getTestUrls } from "./test-env.cjs";

// Долг перед поставщиками (H4, D95).

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date());
const shiftDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

let owner: Awaited<ReturnType<typeof registerOwner>>;
let juice: string;
let supplier: string;

const purchase = (cookie: string, body: Record<string, unknown>) =>
  purchasesPost(req("POST", "/api/v1/purchases", cookie, { items: [{ productId: juice, qty: "10", unitCost: "3000" }], ...body }));
const pay = (cookie: string, body: Record<string, unknown>, id = supplier) =>
  paymentsPost(req("POST", `/api/v1/suppliers/${id}/payments`, cookie, { clientUuid: randomUUID(), ...body }), params(id));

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
  supplier = (await (await suppliersPost(req("POST", "/api/v1/suppliers", owner.cookie, { name: "Coca-Cola" }))).json()).id;
});

describe("приход в долг", () => {
  it("кладовщик оформляет приход в долг со сроком; без поставщика или больше суммы — 422", async () => {
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    const res = await purchase(keeper.cookie, { supplierId: supplier, debtAmount: "20000", dueDate: "2026-12-10" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ total: "30000.00", debtAmount: "20000.00", dueDate: "2026-12-10" });
    expect((await (await purchase(keeper.cookie, { debtAmount: "1000" })).json()).error.details.reason).toBe("PURCHASE_DEBT_NO_SUPPLIER");
    expect((await (await purchase(keeper.cookie, { supplierId: supplier, debtAmount: "30001" })).json()).error.details.reason).toBe("PURCHASE_DEBT_TOO_BIG");
    // Долги видит только владелец и администратор.
    expect((await debtsGet(req("GET", "/api/v1/suppliers/debts", keeper.cookie))).status).toBe(403);
    const list = await (await debtsGet(req("GET", "/api/v1/suppliers/debts", owner.cookie))).json();
    expect(list).toMatchObject({ totalDebt: "20000.00", items: [{ supplierId: supplier, name: "Coca-Cola", balance: "20000.00", nextDueDate: "2026-12-10" }] });
  });
});

describe("оплата поставщику", () => {
  it("не из кассы: гасит старые приходы первыми; переплата — 422; повтор не дублирует", async () => {
    await purchase(owner.cookie, { supplierId: supplier, debtAmount: "10000", date: "2026-11-01", dueDate: "2026-11-15" });
    await purchase(owner.cookie, { supplierId: supplier, debtAmount: "15000", date: "2026-11-05", dueDate: "2026-11-20" });
    const clientUuid = randomUUID();
    const first = await pay(owner.cookie, { clientUuid, amount: "12000", source: "OUTSIDE", note: "Банк" });
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ amount: "12000.00", balance: "13000.00" });
    expect((await pay(owner.cookie, { clientUuid, amount: "12000", source: "OUTSIDE" })).status).toBe(200);
    const over = await pay(owner.cookie, { amount: "13001", source: "OUTSIDE" });
    expect((await over.json()).error.details).toMatchObject({ reason: "SUPPLIER_OVERPAY", balance: "13000.00" });

    const card = await (await supplierDebtGet(req("GET", `/api/v1/suppliers/${supplier}/debt`, owner.cookie), params(supplier))).json();
    expect(card.balance).toBe("13000.00");
    // Первый приход (10 000) закрыт полностью, у второго осталось 13 000.
    expect(card.purchases.map((p: { remaining: string }) => p.remaining)).toEqual(["13000.00"]);
    expect(card.payments).toHaveLength(1);
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'supplier.payment'");
    expect(log.rows[0].details).toMatchObject({ amount: "12000.00", source: "OUTSIDE", balance: "13000.00" });
  });

  it("из кассы — только в своей открытой смене; наличные смены уменьшаются при закрытии", async () => {
    await purchase(owner.cookie, { supplierId: supplier, debtAmount: "20000" });
    expect((await pay(owner.cookie, { amount: "5000", source: "CASH_REGISTER" })).status).toBe(422);
    const registerId = (await (await registersGet(req("GET", "/api/v1/registers", owner.cookie))).json())[0].id;
    const shiftId = (await (await openPost(req("POST", "/api/v1/shifts/open", owner.cookie, { registerId, openingCash: "50000" }))).json()).id;
    expect((await pay(owner.cookie, { amount: "5000", source: "CASH_REGISTER", shiftId })).status).toBe(201);
    const closed = await closePost(req("POST", `/api/v1/shifts/${shiftId}/close`, owner.cookie, { countedCash: "45000" }), params(shiftId));
    expect((await closed.json()).expectedCash).toBe("45000.00");
  });

  it("кладовщик и кассир платить не могут; чужой магазин поставщика не видит", async () => {
    await purchase(owner.cookie, { supplierId: supplier, debtAmount: "1000" });
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await pay(keeper.cookie, { amount: "100", source: "OUTSIDE" })).status).toBe(403);
    const other = await registerOwner("beta@example.com");
    expect((await pay(other.cookie, { amount: "100", source: "OUTSIDE" })).status).toBe(404);
  });
});

describe("сроки и утренняя сводка", () => {
  it("allocatePayments: оплата гасит сначала старые приходы", () => {
    const d = (v: string) => new Prisma.Decimal(v);
    const open = allocatePayments(
      [
        { id: "b", number: 2, date: "2026-11-05", dueDate: "2026-11-20", debt: d("15000") },
        { id: "a", number: 1, date: "2026-11-01", dueDate: "2026-11-15", debt: d("10000") },
      ],
      d("12000"),
    );
    expect(open.map((p) => [p.id, p.remaining.toFixed(2)])).toEqual([["b", "13000.00"]]);
  });

  it("просроченный и сегодняшний долг попадают в список «к оплате» и в утреннюю сводку владельца", async () => {
    const t = today();
    await purchase(owner.cookie, { supplierId: supplier, debtAmount: "7000", date: shiftDay(t, -10), dueDate: shiftDay(t, -2) });
    const fanta = (await (await suppliersPost(req("POST", "/api/v1/suppliers", owner.cookie, { name: "Fanta Trade" }))).json()).id;
    await purchase(owner.cookie, { supplierId: fanta, debtAmount: "4000", dueDate: t });
    await purchase(owner.cookie, { supplierId: fanta, debtAmount: "1000", dueDate: shiftDay(t, 5) });
    const list = await (await debtsGet(req("GET", "/api/v1/suppliers/debts", owner.cookie))).json();
    expect(list.items.map((i: { name: string; dueNow: string; overdue: boolean }) => [i.name, i.dueNow, i.overdue])).toEqual([
      ["Coca-Cola", "7000.00", true],
      ["Fanta Trade", "4000.00", false],
    ]);

    const snapshot = {
      version: 2 as const,
      storeName: "Store",
      reportDate: shiftDay(t, -1),
      generatedAt: new Date().toISOString(),
      salesCount: 0,
      revenue: "0.00",
      cash: "0.00",
      card: "0.00",
      topProducts: [],
      cashiers: [],
      lowStock: [],
      supplierDue: [
        { supplierId: supplier, name: "Coca-Cola", amount: "7000.00", dueDate: shiftDay(t, -2), overdue: true },
        { supplierId: fanta, name: "Fanta Trade", amount: "4000.00", dueDate: t, overdue: false },
      ],
    };
    const text = renderMorningForRole({ snapshot: snapshot as never, role: "OWNER", locale: "ru" })!;
    expect(text).toContain("Оплатить поставщикам:");
    expect(text).toContain("Coca-Cola");
    expect(text).toContain("просрочено");
    expect(text).toContain("срок сегодня");
    expect(renderMorningForRole({ snapshot: snapshot as never, role: "STOREKEEPER", locale: "ru" })).toBeNull();
  });
});
