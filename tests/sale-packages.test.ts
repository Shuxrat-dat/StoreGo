import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { DELETE as packageDelete } from "@/app/api/v1/products/[id]/packages/[packageId]/route";
import { POST as packagesPost } from "@/app/api/v1/products/[id]/packages/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { GET as reportProductsGet } from "@/app/api/v1/reports/products/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/modules/auth/service";
import { getPosCatalog } from "@/modules/inventory/service";
import { getTestUrls } from "./test-env.cjs";

// Продажа и возврат упаковкой (F1b шаг 1, D89): склад в штуках, строка чека — за упаковку.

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

type Owner = Awaited<ReturnType<typeof registerOwner>>;

async function productWithPack(o: Owner, name = "Памперсы 4") {
  const pcs = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [o.tenantId])).rows[0].id;
  const created = await productsPost(req("POST", "/api/v1/products", o.cookie, { name, unitId: pcs, salePrice: "2500" }));
  expect(created.status).toBe(201);
  const id = (await created.json()).id as string;
  const withPack = await packagesPost(req("POST", `/api/v1/products/${id}/packages`, o.cookie, { name: "Пачка", qty: "76", salePrice: "150000", barcodes: [`PACK-${name.length}`] }), {
    params: Promise.resolve({ id }),
  });
  expect(withPack.status).toBe(201);
  return { id, packageId: (await withPack.json()).packages[0].id as string };
}

async function openShift(cookie: string) {
  const registerId = (await (await registersGet(req("GET", "/api/v1/registers", cookie))).json())[0].id;
  const res = await openPost(req("POST", "/api/v1/shifts/open", cookie, { registerId, openingCash: "0" }));
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

type Item = { productId: string; packageId?: string; qty: string; unitPrice: string };
const sell = (cookie: string, shiftId: string, items: Item[], total: string, clientUuid = randomUUID()) =>
  salesPost(req("POST", "/api/v1/sales", cookie, { clientUuid, shiftId, items, payments: [{ method: "CASH", amount: total }] }));

const stock = async (productId: string) => (await db.query("SELECT qty::text FROM stock_balances WHERE product_id = $1", [productId])).rows[0]?.qty as string;
const refundsOf = async (cookie: string, saleId: string) =>
  (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, cookie), { params: Promise.resolve({ id: saleId }) })).json();
const refund = (cookie: string, saleId: string, shiftId: string, saleItemId: string, qty: string, amount: string) =>
  refundsPost(req("POST", `/api/v1/sales/${saleId}/refunds`, cookie, { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId, qty }], payments: [{ method: "CASH", amount }] }), {
    params: Promise.resolve({ id: saleId }),
  });

let owner: Owner;
let diapers: { id: string; packageId: string };
let shiftId: string;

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
  diapers = await productWithPack(owner);
  // 200 шт по 1 500 сум: средняя себестоимость штуки 1 500, пачки — 114 000.
  expect((await purchasesPost(req("POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: diapers.id, qty: "200", unitCost: "1500" }] }))).status).toBe(201);
  shiftId = await openShift(owner.cookie);
});

describe("продажа упаковкой", () => {
  it("пачка списывает 76 шт по цене пачки, штука — 1 шт по цене штуки; себестоимость и движения в штуках", async () => {
    const res = await sell(
      owner.cookie,
      shiftId,
      [
        { productId: diapers.id, packageId: diapers.packageId, qty: "2", unitPrice: "150000" },
        { productId: diapers.id, qty: "3", unitPrice: "2500" },
      ],
      "307500",
    );
    expect(res.status).toBe(201);
    const receipt = await res.json();
    expect(receipt.total).toBe("307500.00");
    expect(receipt.items).toEqual([
      expect.objectContaining({ packageId: diapers.packageId, packageName: "Пачка", unitQty: "76.000", qty: "2.000", unitPrice: "150000.00", lineTotal: "300000.00" }),
      expect.objectContaining({ packageId: null, packageName: null, unitQty: "1.000", qty: "3.000", unitPrice: "2500.00", lineTotal: "7500.00" }),
    ]);
    expect(await stock(diapers.id)).toBe("45.000");
    const costs = await db.query("SELECT cost_at_sale::text FROM sale_items ORDER BY line_total DESC");
    expect(costs.rows.map((r) => r.cost_at_sale)).toEqual(["114000.00", "1500.00"]);
    const moves = await db.query("SELECT qty::text, unit_cost::text FROM stock_movements WHERE type = 'SALE' ORDER BY qty");
    expect(moves.rows).toEqual([
      { qty: "-152.000", unit_cost: "1500.00" },
      { qty: "-3.000", unit_cost: "1500.00" },
    ]);
  });

  it("отчёт по товарам: количество в штуках, прибыль по строкам", async () => {
    await sell(owner.cookie, shiftId, [{ productId: diapers.id, packageId: diapers.packageId, qty: "2", unitPrice: "150000" }, { productId: diapers.id, qty: "3", unitPrice: "2500" }], "307500");
    const report = await (await reportProductsGet(req("GET", "/api/v1/reports/products", owner.cookie))).json();
    expect(report.items).toEqual([expect.objectContaining({ productId: diapers.id, qty: "155.000", revenue: "307500.00", cost: "232500.00", profit: "75000.00" })]);
  });

  it("старая цена пачки, дробное число пачек, упаковка другого товара — отказ без движения склада", async () => {
    const other = await productWithPack(owner, "Спички");
    const bad: Item[][] = [
      [{ productId: diapers.id, packageId: diapers.packageId, qty: "1", unitPrice: "149000" }],
      [{ productId: diapers.id, packageId: diapers.packageId, qty: "1.5", unitPrice: "150000" }],
      [{ productId: diapers.id, packageId: other.packageId, qty: "1", unitPrice: "150000" }],
    ];
    const statuses = [];
    for (const items of bad) statuses.push((await sell(owner.cookie, shiftId, items, "150000")).status);
    expect(statuses).toEqual([422, 422, 404]);
    expect(await stock(diapers.id)).toBe("200.000");
  });

  it("повтор с тем же client_uuid не списывает пачку второй раз", async () => {
    const clientUuid = randomUUID();
    const items = [{ productId: diapers.id, packageId: diapers.packageId, qty: "1", unitPrice: "150000" }];
    expect((await sell(owner.cookie, shiftId, items, "150000", clientUuid)).status).toBe(201);
    const again = await sell(owner.cookie, shiftId, items, "150000", clientUuid);
    expect(again.status).toBe(200);
    expect(await stock(diapers.id)).toBe("124.000");
  });

  it("чужая организация не может продать нашу упаковку", async () => {
    const beta = await registerOwner("beta@example.com");
    const own = await productWithPack(beta, "Вода");
    const betaShift = await openShift(beta.cookie);
    const res = await sell(beta.cookie, betaShift, [{ productId: own.id, packageId: diapers.packageId, qty: "1", unitPrice: "150000" }], "150000");
    expect(res.status).toBe(404);
  });

  it("касса получает упаковки с ценой и штрихкодом, штрихкоды товара — без них", async () => {
    const catalog = await getPosCatalog(await getCurrentUser(owner.cookie.split("=")[1]));
    const p = catalog.products.find((x) => x.id === diapers.id)!;
    expect(p.barcodes).toEqual([]);
    expect(p.packages).toEqual([{ id: diapers.packageId, name: "Пачка", qty: "76.000", salePrice: "150000.00", barcodes: ["PACK-10"] }]);
  });
});

describe("возврат упаковки", () => {
  it("возвращает 76 шт на склад за пачку; дробная пачка — отказ", async () => {
    const sale = await (await sell(owner.cookie, shiftId, [{ productId: diapers.id, packageId: diapers.packageId, qty: "2", unitPrice: "150000" }], "300000")).json();
    const lines = await refundsOf(owner.cookie, sale.id);
    expect(lines.items[0]).toMatchObject({ packageName: "Пачка", unitQty: "76.000", qty: "2.000", remainingQty: "2.000" });
    const saleItemId = lines.items[0].saleItemId;

    expect((await refund(owner.cookie, sale.id, shiftId, saleItemId, "0.5", "75000")).status).toBe(422);
    const ok = await refund(owner.cookie, sale.id, shiftId, saleItemId, "1", "150000");
    expect(ok.status).toBe(201);
    expect((await ok.json()).items[0]).toMatchObject({ packageName: "Пачка", unitQty: "76.000", qty: "1.000", lineTotal: "150000.00" });
    expect(await stock(diapers.id)).toBe("124.000");
    const back = await db.query("SELECT qty::text, unit_cost::text FROM stock_movements WHERE type = 'RETURN'");
    expect(back.rows).toEqual([{ qty: "76.000", unit_cost: "1500.00" }]);

    const report = await (await reportProductsGet(req("GET", "/api/v1/reports/products", owner.cookie))).json();
    expect(report.items[0]).toMatchObject({ qty: "76.000", revenue: "150000.00", cost: "114000.00", profit: "36000.00" });
  });

  it("удаление упаковки не меняет проданные чеки: название остаётся, возврат работает", async () => {
    const sale = await (await sell(owner.cookie, shiftId, [{ productId: diapers.id, packageId: diapers.packageId, qty: "1", unitPrice: "150000" }], "150000")).json();
    const removed = await packageDelete(req("DELETE", `/api/v1/products/${diapers.id}/packages/${diapers.packageId}`, owner.cookie), {
      params: Promise.resolve({ id: diapers.id, packageId: diapers.packageId }),
    });
    expect(removed.status).toBe(200);
    const lines = await refundsOf(owner.cookie, sale.id);
    expect(lines.items[0]).toMatchObject({ packageName: "Пачка", unitQty: "76.000" });
    expect((await refund(owner.cookie, sale.id, shiftId, lines.items[0].saleItemId, "1", "150000")).status).toBe(201);
    expect(await stock(diapers.id)).toBe("200.000");
  });
});
