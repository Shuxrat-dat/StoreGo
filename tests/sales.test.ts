import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as saleGet } from "@/app/api/v1/sales/[id]/route";
import { GET as salesGet, POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as stockGet } from "@/app/api/v1/stock/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { withTenant } from "@/lib/tenant-context";
import { hashToken } from "@/modules/auth/service";
import { lineTotal } from "@/modules/sales/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

type Handler = (r: Request) => Promise<Response>;

function req(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) =>
  h(req(method, path, cookie, body));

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
  return `session=${token}`;
}

async function product(cookie: string, name: string, salePrice: string, unitCode: "pcs" | "kg" = "pcs") {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const unitId = items.find((u: { code: string }) => u.code === unitCode).id;
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, {
    name,
    unitId,
    salePrice,
    isWeighed: unitCode === "kg",
  });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

async function receive(cookie: string, productId: string, qty: string, unitCost: string) {
  const res = await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId, qty, unitCost }] });
  expect(res.status).toBe(201);
}

// Касса для второй смены (у владельца и кассира должны быть разные кассы).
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

const sell = (cookie: string, body: unknown) => call(salesPost, "POST", "/api/v1/sales", cookie, body);
const closeShift = (cookie: string, id: string, countedCash: string) =>
  closePost(req("POST", `/api/v1/shifts/${id}/close`, cookie, { countedCash }), { params: Promise.resolve({ id }) });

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

describe("сумма строки", () => {
  it("округляется до целого сума", () => {
    const D = (v: string) => new Prisma.Decimal(v);
    expect(lineTotal(D("0.333"), D("8500")).toFixed(2)).toBe("2831.00");
    expect(lineTotal(D("0.350"), D("42000")).toFixed(2)).toBe("14700.00");
    expect(lineTotal(D("3"), D("5000")).toFixed(2)).toBe("15000.00");
  });
});

describe("продажа", () => {
  it("проводит чек: позиции, оплата, списание остатка, себестоимость, НЕ ФИСКАЛЬНЫЙ", async () => {
    const banan = await product(owner.cookie, "Banan", "16000", "kg");
    const sut = await product(owner.cookie, "Sut", "18000");
    await receive(owner.cookie, banan, "10", "11000");
    await receive(owner.cookie, sut, "20", "14000");
    const shiftId = await openShift(owner.cookie);

    const res = await sell(owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      items: [
        { productId: banan, qty: "1.5", unitPrice: "16000" },
        { productId: sut, qty: "2", unitPrice: "18000" },
      ],
      payments: [{ method: "CASH", amount: "60000" }],
    });
    expect(res.status).toBe(201);
    const receipt = await res.json();
    expect(receipt).toMatchObject({ number: 1, total: "60000.00", status: "COMPLETED", fiscalStatus: "NOT_FISCAL", negativeStock: [] });
    expect(receipt.items.map((i: { name: string; qty: string; lineTotal: string }) => [i.name, i.qty, i.lineTotal])).toEqual([
      ["Banan", "1.500", "24000.00"],
      ["Sut", "2.000", "36000.00"],
    ]);
    expect(receipt.items[0]).not.toHaveProperty("costAtSale");

    expect(await qtyOf(owner.cookie, banan)).toBe("8.500");
    expect(await qtyOf(owner.cookie, sut)).toBe("18.000");
    const { rows } = await db.query("SELECT cost_at_sale::text AS c FROM sale_items ORDER BY line_total");
    expect(rows.map((r) => r.c)).toEqual(["11000.00", "14000.00"]);
  });

  it("смешанная оплата наличными и картой", async () => {
    const id = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const res = await sell(owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: id, qty: "3", unitPrice: "5000" }],
      payments: [
        { method: "CASH", amount: "10000" },
        { method: "CARD", amount: "5000" },
      ],
    });
    expect(res.status).toBe(201);
    expect((await res.json()).payments).toEqual([
      { method: "CASH", amount: "10000.00" },
      { method: "CARD", amount: "5000.00" },
    ]);
  });

  it("атомарность: ошибка во второй позиции — ничего не сохраняется", async () => {
    const ok = await product(owner.cookie, "Olma", "12000", "kg");
    const pcs = await product(owner.cookie, "Non", "5000");
    await receive(owner.cookie, ok, "10", "9000");
    const shiftId = await openShift(owner.cookie);
    const res = await sell(owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      items: [
        { productId: ok, qty: "1", unitPrice: "12000" },
        { productId: pcs, qty: "0.5", unitPrice: "5000" },
      ],
      payments: [{ method: "CASH", amount: "14500" }],
    });
    expect(res.status).toBe(422);
    const { rows } = await db.query(
      "SELECT (SELECT count(*) FROM sales)::int AS sales, (SELECT count(*) FROM stock_movements WHERE type = 'SALE')::int AS moves",
    );
    expect(rows[0]).toEqual({ sales: 0, moves: 0 });
    expect(await qtyOf(owner.cookie, ok)).toBe("10.000");
  });

  it("повтор того же clientUuid не создаёт дубль и возвращает тот же чек (200)", async () => {
    const id = await product(owner.cookie, "Kola", "12000");
    await receive(owner.cookie, id, "10", "8000");
    const shiftId = await openShift(owner.cookie);
    const body = {
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: id, qty: "1", unitPrice: "12000" }],
      payments: [{ method: "CARD", amount: "12000" }],
    };
    const first = await sell(owner.cookie, body);
    const second = await sell(owner.cookie, body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((await second.json()).id).toBe((await first.json()).id);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM sales");
    expect(rows[0].n).toBe(1);
    expect(await qtyOf(owner.cookie, id)).toBe("9.000");
  });

  it("одновременная отправка одного чека — один чек", async () => {
    const id = await product(owner.cookie, "Tuxum", "1200");
    const shiftId = await openShift(owner.cookie);
    const body = {
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: id, qty: "10", unitPrice: "1200" }],
      payments: [{ method: "CASH", amount: "12000" }],
    };
    const results = await Promise.all([sell(owner.cookie, body), sell(owner.cookie, body), sell(owner.cookie, body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM sales");
    expect(rows[0].n).toBe(1);
  });

  it("20 параллельных продаж одного товара дают правильный остаток и уникальные номера", async () => {
    const id = await product(owner.cookie, "Guruch", "14000", "kg");
    await receive(owner.cookie, id, "100", "11000");
    const shiftId = await openShift(owner.cookie);
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        sell(owner.cookie, {
          clientUuid: randomUUID(),
          shiftId,
          items: [{ productId: id, qty: "1.25", unitPrice: "14000" }],
          payments: [{ method: "CASH", amount: "17500" }],
        }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = (await Promise.all(results.map((r) => r.json()))).map((r) => r.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await qtyOf(owner.cookie, id)).toBe("75.000");
  });

  it("продажа при нулевом остатке проходит и отмечается отрицательным остатком", async () => {
    const id = await product(owner.cookie, "Piyoz", "8500", "kg");
    const shiftId = await openShift(owner.cookie);
    const res = await sell(owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: id, qty: "2", unitPrice: "8500" }],
      payments: [{ method: "CASH", amount: "17000" }],
    });
    expect(res.status).toBe(201);
    expect((await res.json()).negativeStock).toEqual([id]);
    expect(await qtyOf(owner.cookie, id)).toBe("-2.000");
    const negative = (await (await call(stockGet, "GET", "/api/v1/stock?negative=true", owner.cookie)).json()).items;
    expect(negative.map((s: { productId: string }) => s.productId)).toEqual([id]);
  });
});

describe("проверки продажи", () => {
  async function setup() {
    const id = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const body = (patch: Record<string, unknown> = {}) => ({
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: id, qty: "2", unitPrice: "5000" }],
      payments: [{ method: "CASH", amount: "10000" }],
      ...patch,
    });
    return { id, shiftId, body };
  }

  it("сумма оплат не равна итогу — 422", async () => {
    const { body } = await setup();
    expect((await sell(owner.cookie, body({ payments: [{ method: "CASH", amount: "9999" }] }))).status).toBe(422);
  });

  it("цена изменилась — 422; с новой ценой — 201", async () => {
    const { id, body } = await setup();
    const patch = await productPatch(req("PATCH", `/api/v1/products/${id}`, owner.cookie, { salePrice: "5500" }), {
      params: Promise.resolve({ id }),
    });
    expect(patch.status).toBe(200);
    expect((await sell(owner.cookie, body())).status).toBe(422);
    expect(
      (
        await sell(
          owner.cookie,
          body({ items: [{ productId: id, qty: "2", unitPrice: "5500" }], payments: [{ method: "CASH", amount: "11000" }] }),
        )
      ).status,
    ).toBe(201);
  });

  it("дробное количество штучного товара — 422", async () => {
    const { id, body } = await setup();
    expect(
      (await sell(owner.cookie, body({ items: [{ productId: id, qty: "1.5", unitPrice: "5000" }], payments: [{ method: "CASH", amount: "7500" }] })))
        .status,
    ).toBe(422);
  });

  it("без открытой смены нельзя: закрытая смена — 422", async () => {
    const { shiftId, body } = await setup();
    await closeShift(owner.cookie, shiftId, "0");
    expect((await sell(owner.cookie, body())).status).toBe(422);
  });

  it("чужая смена — 422; кладовщик — 403", async () => {
    const { body } = await setup();
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await sell(cashier, body())).status).toBe(422);
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await sell(keeper, body())).status).toBe(403);
  });

  it("товар другого магазина — 404", async () => {
    const { body } = await setup();
    const other = await registerOwner("other@example.com");
    const foreign = await product(other.cookie, "Begona", "5000");
    expect((await sell(owner.cookie, body({ items: [{ productId: foreign, qty: "2", unitPrice: "5000" }] }))).status).toBe(404);
  });
});

describe("смена и продажи", () => {
  it("ожидаемая сумма при закрытии = начальная + наличные продажи (карта не входит)", async () => {
    const id = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie, undefined, "100000");
    await sell(owner.cookie, {
      clientUuid: randomUUID(),
      shiftId,
      items: [{ productId: id, qty: "4", unitPrice: "5000" }],
      payments: [
        { method: "CASH", amount: "15000" },
        { method: "CARD", amount: "5000" },
      ],
    });
    const closed = await (await closeShift(owner.cookie, shiftId, "115000")).json();
    expect(closed.expectedCash).toBe("115000.00");
    expect(closed.difference).toBe("0.00");
  });
});

describe("чеки и права", () => {
  it("кассир видит только чеки своих смен; владелец — все; чужой чек кассиру — 403", async () => {
    const id = await product(owner.cookie, "Non", "5000");
    const cashier = await staff(owner.tenantId, "CASHIER");
    const ownerShift = await openShift(owner.cookie);
    const cashierShift = await openShift(cashier, await extraRegister(owner.tenantId, "Kassa 2"));
    const sale = (cookie: string, shiftId: string) =>
      sell(cookie, {
        clientUuid: randomUUID(),
        shiftId,
        items: [{ productId: id, qty: "1", unitPrice: "5000" }],
        payments: [{ method: "CASH", amount: "5000" }],
      });
    const ownerSale = await (await sale(owner.cookie, ownerShift)).json();
    await sale(cashier, cashierShift);

    const mine = (await (await call(salesGet, "GET", "/api/v1/sales", cashier)).json()).items;
    expect(mine).toHaveLength(1);
    const all = (await (await call(salesGet, "GET", "/api/v1/sales", owner.cookie)).json()).items;
    expect(all).toHaveLength(2);

    const get = (cookie: string, saleId: string) =>
      saleGet(req("GET", `/api/v1/sales/${saleId}`, cookie), { params: Promise.resolve({ id: saleId }) });
    expect((await get(cashier, ownerSale.id)).status).toBe(403);
    expect((await get(owner.cookie, ownerSale.id)).status).toBe(200);
  });

  it("проведённый чек нельзя изменить даже напрямую из приложения", async () => {
    const id = await product(owner.cookie, "Non", "5000");
    const shiftId = await openShift(owner.cookie);
    const sale = await (
      await sell(owner.cookie, {
        clientUuid: randomUUID(),
        shiftId,
        items: [{ productId: id, qty: "1", unitPrice: "5000" }],
        payments: [{ method: "CASH", amount: "5000" }],
      })
    ).json();
    await expect(
      withTenant(owner.tenantId, (tx) => tx.$executeRaw`UPDATE sales SET total = 1 WHERE id = ${sale.id}::uuid`),
    ).rejects.toThrow();
    await expect(
      withTenant(owner.tenantId, (tx) => tx.$executeRaw`DELETE FROM sale_items WHERE sale_id = ${sale.id}::uuid`),
    ).rejects.toThrow();
  });
});
