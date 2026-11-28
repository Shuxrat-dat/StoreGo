import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as debtGet } from "@/app/api/v1/customers/[id]/debt/route";
import { POST as debtPaymentsPost } from "@/app/api/v1/customers/[id]/debt-payments/route";
import { GET as customerGet } from "@/app/api/v1/customers/[id]/route";
import { GET as debtorsGet } from "@/app/api/v1/customers/debtors/route";
import { POST as customersPost } from "@/app/api/v1/customers/route";
import { PUT as settingsPut } from "@/app/api/v1/loyalty/settings/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { PATCH as debtPermissionPatch } from "@/app/api/v1/users/[id]/debt-permission/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { debtRefund } from "@/components/receipts/refund-math";
import { debtBackFor } from "@/modules/customers/debt-service";
import { translate } from "@/lib/i18n/messages";
import { buildReceiptBytes, encodeText, type PrintableReceipt } from "@/modules/printing/escpos";
import { Prisma } from "@/generated/prisma/client";
import { getTestUrls } from "./test-env.cjs";

// Насия — продажа в долг (H1, D91).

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
  // Клиенты — с тарифа BUSINESS.
  await db.query("UPDATE tenants SET plan = 'BUSINESS' WHERE id = $1", [user.tenantId]);
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role === "CASHIER" ? "Кассир" : "Админ", role],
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

type Pay = { method: "CASH" | "CARD" | "COINS" | "DEBT"; amount: string };
const sell = (cookie: string, shiftId: string, qty: string, payments: Pay[], customerId: string | null = customer, clientUuid = randomUUID()) =>
  salesPost(req("POST", "/api/v1/sales", cookie, { clientUuid, shiftId, customerId, items: [{ productId: juice, qty, unitPrice: "5000" }], payments }));
const pay = (cookie: string, shiftId: string, amount: string, method: "CASH" | "CARD" = "CASH", clientUuid = randomUUID(), id = customer) =>
  debtPaymentsPost(req("POST", `/api/v1/customers/${id}/debt-payments`, cookie, { clientUuid, shiftId, method, amount }), params(id));
const debtOf = async (id = customer) => (await (await customerGet(req("GET", `/api/v1/customers/${id}`, owner.cookie), params(id))).json()).debt as string;
const refund = async (cookie: string, shiftId: string, saleId: string, qty: string, payments: { method: "CASH" | "CARD"; amount: string }[]) => {
  const lines = await (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, cookie), params(saleId))).json();
  return refundsPost(
    req("POST", `/api/v1/sales/${saleId}/refunds`, cookie, { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId: lines.items[0].saleItemId, qty }], payments }),
    params(saleId),
  );
};

let owner: Awaited<ReturnType<typeof registerOwner>>;
let juice: string;
let customer: string;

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
  expect((await purchasesPost(req("POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: juice, qty: "100", unitCost: "3000" }] }))).status).toBe(201);
  customer = (await (await customersPost(req("POST", "/api/v1/customers", owner.cookie, { name: "Ali", phone: "901234567" }))).json()).id;
});

describe("продажа в долг", () => {
  it("часть чека в долг: остаток долга клиента, строка «В долг» в чеке, журнал долга", async () => {
    const shiftId = await openShift(owner.cookie);
    const res = await sell(owner.cookie, shiftId, "4", [{ method: "CASH", amount: "6000" }, { method: "DEBT", amount: "14000" }]);
    expect(res.status).toBe(201);
    const receipt = await res.json();
    expect(receipt.payments).toEqual(expect.arrayContaining([{ method: "DEBT", amount: "14000.00" }]));
    expect(receipt.debt).toEqual({ balance: "14000.00" });
    expect(await debtOf()).toBe("14000.00");
    // Второй чек в долг тому же клиенту: долг складывается, лимита нет.
    await sell(owner.cookie, shiftId, "2", [{ method: "DEBT", amount: "10000" }]);
    const history = await (await debtGet(req("GET", `/api/v1/customers/${customer}/debt`, owner.cookie), params(customer))).json();
    expect(history.balance).toBe("24000.00");
    expect(history.items.map((i: { type: string; amount: string }) => [i.type, i.amount])).toEqual([["SALE", "10000.00"], ["SALE", "14000.00"]]);
  });

  it("без клиента — 422 DEBT_NO_CUSTOMER; повтор чека не добавляет долг второй раз", async () => {
    const shiftId = await openShift(owner.cookie);
    const noCustomer = await sell(owner.cookie, shiftId, "1", [{ method: "DEBT", amount: "5000" }], null);
    expect(noCustomer.status).toBe(422);
    expect((await noCustomer.json()).error.details.reason).toBe("DEBT_NO_CUSTOMER");
    const clientUuid = randomUUID();
    expect((await sell(owner.cookie, shiftId, "1", [{ method: "DEBT", amount: "5000" }], customer, clientUuid)).status).toBe(201);
    const again = await sell(owner.cookie, shiftId, "1", [{ method: "DEBT", amount: "5000" }], customer, clientUuid);
    expect(again.status).toBe(200);
    expect((await again.json()).debt).toEqual({ balance: "5000.00" });
    expect(await debtOf()).toBe("5000.00");
  });

  it("кассир без разрешения — 403; владелец разрешает — продаёт; отзывает — снова 403; админ разрешать не может", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const admin = await staff(owner.tenantId, "ADMIN");
    const shiftId = await openShift(cashier.cookie);
    const debt = [{ method: "DEBT" as const, amount: "5000" }];
    expect((await sell(cashier.cookie, shiftId, "1", debt)).status).toBe(403);
    expect((await debtPermissionPatch(req("PATCH", `/api/v1/users/${cashier.id}/debt-permission`, admin.cookie, { allowed: true }), params(cashier.id))).status).toBe(403);
    const grant = await debtPermissionPatch(req("PATCH", `/api/v1/users/${cashier.id}/debt-permission`, owner.cookie, { allowed: true }), params(cashier.id));
    expect(await grant.json()).toEqual({ userId: cashier.id, debtAllowed: true });
    expect((await sell(cashier.cookie, shiftId, "1", debt)).status).toBe(201);
    await debtPermissionPatch(req("PATCH", `/api/v1/users/${cashier.id}/debt-permission`, owner.cookie, { allowed: false }), params(cashier.id));
    expect((await sell(cashier.cookie, shiftId, "1", debt)).status).toBe(403);
  });

  it("монеты начисляются только на деньги, полученные сразу (часть в долг не в счёт)", async () => {
    expect((await settingsPut(req("PUT", "/api/v1/loyalty/settings", owner.cookie, { accrualPercent: "10", maxRedeemPercent: "0", welcomeCoins: 0 }))).status).toBe(200);
    const shiftId = await openShift(owner.cookie);
    const receipt = await (await sell(owner.cookie, shiftId, "2", [{ method: "CASH", amount: "4000" }, { method: "DEBT", amount: "6000" }])).json();
    expect(receipt.loyalty.accrued).toBe(400);
  });
});

describe("погашение долга", () => {
  it("кассир принимает погашение в своей смене; повтор не дублирует; переплата — 422; наличные входят в смену", async () => {
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, "10", [{ method: "CASH", amount: "10000" }, { method: "DEBT", amount: "40000" }]);
    const cashier = await staff(owner.tenantId, "CASHIER");
    // Вторая касса магазина: у кассира своя смена.
    await db.query(
      `INSERT INTO registers (tenant_id, store_id, name, updated_at) VALUES ($1, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), 'Касса 2', now())`,
      [owner.tenantId],
    );
    const cashierShift = await openShift(cashier.cookie, 1);

    const clientUuid = randomUUID();
    const first = await pay(cashier.cookie, cashierShift, "25000", "CASH", clientUuid);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ method: "CASH", amount: "25000.00", balance: "15000.00" });
    const again = await pay(cashier.cookie, cashierShift, "25000", "CASH", clientUuid);
    expect(again.status).toBe(200);
    expect(await debtOf()).toBe("15000.00");

    const over = await pay(cashier.cookie, cashierShift, "20000");
    expect(over.status).toBe(422);
    expect((await over.json()).error.details).toMatchObject({ reason: "DEBT_OVERPAY", balance: "15000.00" });
    expect((await pay(cashier.cookie, cashierShift, "15000", "CARD")).status).toBe(201);
    expect(await debtOf()).toBe("0.00");

    // Смена кассира: продаж нет, наличные погашения 25 000 (карта в кассу не входит).
    const closed = await closePost(req("POST", `/api/v1/shifts/${cashierShift}/close`, cashier.cookie, { countedCash: "25000" }), params(cashierShift));
    expect((await closed.json()).expectedCash).toBe("25000.00");
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'debt.payment' ORDER BY created_at");
    expect(log.rows.map((r) => r.details.balance)).toEqual(["15000.00", "0.00"]);
  });

  it("чужой смене и чужому магазину погашать нельзя", async () => {
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, "1", [{ method: "DEBT", amount: "5000" }]);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await pay(cashier.cookie, shiftId, "1000")).status).toBe(422);
    const other = await registerOwner("beta@example.com");
    const otherShift = await openShift(other.cookie);
    expect((await pay(other.cookie, otherShift, "1000")).status).toBe(404);
    expect(await debtOf()).toBe("5000.00");
  });
});

describe("возврат из чека в долг", () => {
  it("сначала уменьшает долг; если долг уже погашен — возврат деньгами", async () => {
    const shiftId = await openShift(owner.cookie);
    const sale = await (await sell(owner.cookie, shiftId, "4", [{ method: "DEBT", amount: "20000" }])).json();

    const first = await refund(owner.cookie, shiftId, sale.id, "1", []);
    expect(first.status).toBe(201);
    expect((await first.json()).payments).toEqual([{ method: "DEBT", amount: "5000.00", manual: false }]);
    expect(await debtOf()).toBe("15000.00");

    expect((await pay(owner.cookie, shiftId, "15000")).status).toBe(201);
    const mismatch = await refund(owner.cookie, shiftId, sale.id, "1", []);
    expect((await mismatch.json()).error.details).toMatchObject({ reason: "PAYMENTS_MISMATCH", debtBack: 0 });
    const cash = await refund(owner.cookie, shiftId, sale.id, "1", [{ method: "CASH", amount: "5000" }]);
    expect(cash.status).toBe(201);
    expect(await debtOf()).toBe("0.00");
    // Наличными нельзя вернуть больше погашенной части чека.
    expect((await refund(owner.cookie, shiftId, sale.id, "1", [{ method: "CARD", amount: "5000" }])).status).toBe(422);
  });

  it("окно возврата получает текущий долг клиента и считает ту же долю, что сервер", async () => {
    const shiftId = await openShift(owner.cookie);
    const sale = await (await sell(owner.cookie, shiftId, "4", [{ method: "CASH", amount: "5000" }, { method: "DEBT", amount: "15000" }])).json();
    const list = await (await refundsGet(req("GET", `/api/v1/sales/${sale.id}/refunds`, owner.cookie), params(sale.id))).json();
    expect(list.customerDebt).toBe("15000.00");
    const plain = await (await sell(owner.cookie, shiftId, "1", [{ method: "CASH", amount: "5000" }])).json();
    expect((await (await refundsGet(req("GET", `/api/v1/sales/${plain.id}/refunds`, owner.cookie), params(plain.id))).json()).customerDebt).toBeNull();

    const paid = [{ method: "CASH" as const, amount: "5000.00" }, { method: "DEBT" as const, amount: "15000.00" }];
    // Возврат 2 шт (10 000): весь — в счёт долга.
    expect(debtRefund({ refundCents: BigInt(1000000), paid, refunded: [], customerDebt: "15000.00" })).toEqual({ debtBack: BigInt(1000000), cashExtra: BigInt(500000) });
    // Клиент погасил долг до 3 000: долг уменьшится на 3 000, остальное наличными (предел наличных вырос на 12 000).
    expect(debtRefund({ refundCents: BigInt(1000000), paid, refunded: [], customerDebt: "3000.00" })).toEqual({ debtBack: BigInt(300000), cashExtra: BigInt(1200000) });
    // Чек без долга — ничего не меняется.
    expect(debtRefund({ refundCents: BigInt(500000), paid: [paid[0]], refunded: [], customerDebt: null })).toEqual({ debtBack: BigInt(0), cashExtra: BigInt(0) });
  });

  it("debtBackFor: меньшее из суммы возврата, долговой части чека и текущего долга", () => {
    const d = (v: string) => new Prisma.Decimal(v);
    expect(debtBackFor({ refundLeft: d("5000"), saleDebtLeft: d("20000"), balance: d("30000") }).toFixed(2)).toBe("5000.00");
    expect(debtBackFor({ refundLeft: d("5000"), saleDebtLeft: d("3000"), balance: d("30000") }).toFixed(2)).toBe("3000.00");
    expect(debtBackFor({ refundLeft: d("5000"), saleDebtLeft: d("20000"), balance: d("0") }).toFixed(2)).toBe("0.00");
  });
});

describe("печать чека в долг", () => {
  const has = (bytes: Uint8Array, text: string) => {
    const needle = encodeText(text, 866);
    outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
      return true;
    }
    return false;
  };
  const receipt: PrintableReceipt = {
    number: 3,
    createdAt: "2026-12-02T08:00:00.000Z",
    total: "20000.00",
    items: [{ name: "Сок", unitCode: "pcs", qty: "4.000", unitPrice: "5000.00", lineTotal: "20000.00" }],
    payments: [
      { method: "CASH", amount: "5000.00" },
      { method: "DEBT", amount: "15000.00" },
    ],
    customer: { name: "Ali" },
    debt: { balance: "15000.00" },
  };
  const t = (key: Parameters<typeof translate>[1]) => translate("ru", key);
  const labels = {
    brand: "StoreGo",
    notFiscal: t("pos.receipt.notFiscal"),
    copy: t("pos.receipt.copy"),
    title: "Чек №3",
    total: t("pos.total"),
    cash: t("pos.pay.cash"),
    card: t("pos.pay.card"),
    coins: t("pos.pay.coins"),
    debt: t("pos.pay.debt"),
    customer: t("pos.receipt.customer"),
    debtBalance: t("pos.receipt.debtBalance"),
    received: t("pos.received"),
    change: t("pos.change"),
    thanks: t("pos.receipt.thanks"),
    currency: t("pos.currency"),
  };

  it("строка «В долг» и остаток долга клиента печатаются; чек остаётся «НЕ ФИСКАЛЬНЫЙ»", () => {
    const bytes = buildReceiptBytes(receipt, { width: "80", codepage: 866, storeName: "Магазин", unitLabel: () => "шт", labels });
    for (const text of ["В долг", "15 000", "Долг клиента", "НЕ ФИСКАЛЬНЫЙ"]) expect(has(bytes, text)).toBe(true);
    expect(has(buildReceiptBytes({ ...receipt, debt: null }, { width: "80", codepage: 866, storeName: "Магазин", unitLabel: () => "шт", labels }), "Долг клиента")).toBe(false);
  });
});

describe("должники", () => {
  it("список должников и общий долг — владельцу; кассиру нельзя", async () => {
    const shiftId = await openShift(owner.cookie);
    const second = (await (await customersPost(req("POST", "/api/v1/customers", owner.cookie, { name: "Vali", phone: "907654321" }))).json()).id;
    await sell(owner.cookie, shiftId, "1", [{ method: "DEBT", amount: "5000" }]);
    await sell(owner.cookie, shiftId, "3", [{ method: "DEBT", amount: "15000" }], second);
    await sell(owner.cookie, shiftId, "1", [{ method: "CASH", amount: "5000" }]);
    const list = await (await debtorsGet(req("GET", "/api/v1/customers/debtors", owner.cookie))).json();
    expect(list).toMatchObject({ total: 2, totalDebt: "20000.00" });
    expect(list.items.map((i: { name: string; debt: string }) => [i.name, i.debt])).toEqual([["Vali", "15000.00"], ["Ali", "5000.00"]]);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await debtorsGet(req("GET", "/api/v1/customers/debtors", cashier.cookie))).status).toBe(403);
  });
});
