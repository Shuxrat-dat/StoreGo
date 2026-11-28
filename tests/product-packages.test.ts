import { Client } from "pg";
import { Prisma } from "@/generated/prisma/client";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { DELETE as barcodeDelete } from "@/app/api/v1/products/[id]/barcodes/[code]/route";
import { DELETE as packageDelete, PATCH as packagePatch } from "@/app/api/v1/products/[id]/packages/[packageId]/route";
import { POST as packagesPost } from "@/app/api/v1/products/[id]/packages/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { GET as productsGet, POST as productsPost } from "@/app/api/v1/products/route";
import { prisma } from "@/lib/db";
import { getCurrentUser, hashToken } from "@/modules/auth/service";
import { autoPiecePrice } from "@/modules/catalog/package-price";
import { getPosCatalog } from "@/modules/inventory/service";
import { getTestUrls } from "./test-env.cjs";

// Фасовки (F1 шаг а, D87): упаковки товара, их штрихкоды и автоматическая цена штуки.

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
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
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, updated_at)
     VALUES ($1, $2, 'x', 'Cashier', 'CASHIER'::role, now()) RETURNING id`,
    [tenantId, `cashier-${tenantId.slice(0, 6)}@example.com`],
  );
  const token = `token-cashier-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

const unitId = async (tenantId: string, code: string) =>
  (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = $2", [tenantId, code])).rows[0].id as string;

const createProduct = async (body: Record<string, unknown>, cookie = owner.cookie) => {
  const res = await productsPost(req("POST", "/api/v1/products", cookie, { name: "Памперсы 4", unitId: pcs, salePrice: "2500", ...body }));
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string };
};
const addPackage = (id: string, body: Record<string, unknown>, cookie = owner.cookie) =>
  packagesPost(req("POST", `/api/v1/products/${id}/packages`, cookie, { name: "Пачка", qty: "76", salePrice: "150000", ...body }), { params: Promise.resolve({ id }) });
const editPackage = (id: string, packageId: string, body: unknown, cookie = owner.cookie) =>
  packagePatch(req("PATCH", `/api/v1/products/${id}/packages/${packageId}`, cookie, body), { params: Promise.resolve({ id, packageId }) });
const removePackage = (id: string, packageId: string, cookie = owner.cookie) =>
  packageDelete(req("DELETE", `/api/v1/products/${id}/packages/${packageId}`, cookie), { params: Promise.resolve({ id, packageId }) });
const editProduct = (id: string, body: unknown, cookie = owner.cookie) =>
  productPatch(req("PATCH", `/api/v1/products/${id}`, cookie, body), { params: Promise.resolve({ id }) });

let owner: Awaited<ReturnType<typeof registerOwner>>;
let pcs: string;
let kg: string;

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
  pcs = await unitId(owner.tenantId, "pcs");
  kg = await unitId(owner.tenantId, "kg");
});

describe("расчёт цены штуки от упаковки", () => {
  const d = (v: string) => new Prisma.Decimal(v);
  it("делит цену упаковки на количество и округляет вверх до целого сума", () => {
    expect(autoPiecePrice([{ qty: d("76"), salePrice: d("150000") }])?.toFixed(2)).toBe("1974.00");
    expect(autoPiecePrice([{ qty: d("8"), salePrice: d("3000") }])?.toFixed(2)).toBe("375.00");
  });
  it("берёт самую маленькую упаковку; без упаковок — null", () => {
    const blockAndPack = [
      { qty: d("200"), salePrice: d("300000") },
      { qty: d("20"), salePrice: d("32000") },
    ];
    expect(autoPiecePrice(blockAndPack)?.toFixed(2)).toBe("1600.00");
    expect(autoPiecePrice([])).toBeNull();
  });
});

describe("упаковки товара", () => {
  it("создаётся с ценой и штрихкодом; штрихкод пачки с самого товара переносится на упаковку", async () => {
    const product = await createProduct({ barcodes: ["4600000000017", "PIECE-1"] });
    const res = await addPackage(product.id, { barcodes: ["4600000000017"] });
    expect(res.status).toBe(201);
    const card = await res.json();
    expect(card.barcodes).toEqual(["PIECE-1"]);
    expect(card.packages).toEqual([{ id: expect.any(String), name: "Пачка", qty: "76.000", salePrice: "150000.00", barcodes: ["4600000000017"] }]);
    expect(card.salePriceAuto).toBe(false);
    expect(card.salePrice).toBe("2500.00");
  });

  it("неверное количество и весовой товар — 422; штрихкод другого товара — 409", async () => {
    const product = await createProduct({});
    for (const qty of ["1", "0", "2.5"]) {
      const res = await addPackage(product.id, { qty });
      expect(res.status).toBe(422);
      expect((await res.json()).error.details.reason).toBe("PACKAGE_QTY");
    }
    const weighed = await createProduct({ name: "Яблоки", unitId: kg, isWeighed: true });
    const w = await addPackage(weighed.id, { qty: "10" });
    expect(w.status).toBe(422);
    expect((await w.json()).error.details.reason).toBe("PACKAGE_WEIGHED");

    await createProduct({ name: "Вода", barcodes: ["4600000000024"] });
    expect((await addPackage(product.id, { barcodes: ["4600000000024"] })).status).toBe(409);
  });

  it("кассир упаковки не меняет (403); чужая организация упаковку не видит (404)", async () => {
    const product = await createProduct({});
    expect((await addPackage(product.id, {}, await cashier(owner.tenantId))).status).toBe(403);
    const pkg = (await (await addPackage(product.id, {})).json()).packages[0];
    const other = await registerOwner("beta@example.com");
    expect((await editPackage(product.id, pkg.id, { salePrice: "1" }, other.cookie)).status).toBe(404);
    expect((await removePackage(product.id, pkg.id, other.cookie)).status).toBe(404);
  });

  it("изменение и удаление упаковки; удаление убирает её штрихкоды", async () => {
    const product = await createProduct({});
    const pkg = (await (await addPackage(product.id, { barcodes: ["PACK-76"] })).json()).packages[0];
    const edited = await (await editPackage(product.id, pkg.id, { name: "Большая пачка", barcodes: ["PACK-76B"] })).json();
    expect(edited.packages[0]).toMatchObject({ name: "Большая пачка", barcodes: ["PACK-76B"] });
    const removed = await removePackage(product.id, pkg.id);
    expect(removed.status).toBe(200);
    expect((await removed.json()).packages).toEqual([]);
    expect((await db.query("SELECT count(*)::int AS n FROM barcodes WHERE code LIKE 'PACK-%'")).rows[0].n).toBe(0);
  });
});

describe("автоматическая цена штуки", () => {
  it("включается у товара с упаковкой и пересчитывается при смене цены упаковки", async () => {
    const product = await createProduct({});
    const pkg = (await (await addPackage(product.id, {})).json()).packages[0];
    const auto = await (await editProduct(product.id, { salePriceAuto: true })).json();
    expect(auto).toMatchObject({ salePriceAuto: true, salePrice: "1974.00" });
    const repriced = await (await editPackage(product.id, pkg.id, { salePrice: "152000" })).json();
    expect(repriced.salePrice).toBe("2000.00");
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'product.price' ORDER BY created_at");
    expect(log.rows.map((r) => r.details.to)).toEqual(["1974.00", "2000.00"]);
  });

  it("цена вручную выключает автоматическую; ручная цена может быть выше доли упаковки (спички 500 сум, блок 8 шт за 3 000)", async () => {
    const matches = await createProduct({ name: "Спички", salePrice: "500" });
    const pkg = (await (await addPackage(matches.id, { name: "Блок", qty: "8", salePrice: "3000" })).json()).packages[0];
    expect((await (await editProduct(matches.id, { salePriceAuto: true })).json()).salePrice).toBe("375.00");
    const manual = await (await editProduct(matches.id, { salePrice: "500" })).json();
    expect(manual).toMatchObject({ salePriceAuto: false, salePrice: "500.00" });
    expect((await (await editPackage(matches.id, pkg.id, { salePrice: "3200" })).json()).salePrice).toBe("500.00");
  });

  it("без упаковки и вместе с ценой — 422; удаление последней упаковки выключает автоцену и оставляет цену", async () => {
    const product = await createProduct({});
    const none = await editProduct(product.id, { salePriceAuto: true });
    expect((await none.json()).error.details.reason).toBe("PRICE_AUTO_NO_PACKAGE");
    const pkg = (await (await addPackage(product.id, {})).json()).packages[0];
    const both = await editProduct(product.id, { salePriceAuto: true, salePrice: "100" });
    expect((await both.json()).error.details.reason).toBe("PRICE_AUTO_CONFLICT");
    await editProduct(product.id, { salePriceAuto: true });
    const card = await (await removePackage(product.id, pkg.id)).json();
    expect(card).toMatchObject({ salePriceAuto: false, salePrice: "1974.00" });
  });

  it("товар с упаковкой нельзя сделать весовым", async () => {
    const product = await createProduct({ unitId: kg });
    await addPackage(product.id, { qty: "25", salePrice: "250000" });
    const res = await editProduct(product.id, { isWeighed: true });
    expect((await res.json()).error.details.reason).toBe("PACKAGE_WEIGHED");
  });
});

describe("штрихкод упаковки до продажи упаковкой (F1b)", () => {
  it("не попадает в кассу и в поиск сканера прихода, но находится общим поиском", async () => {
    const product = await createProduct({ barcodes: ["PIECE-1"] });
    await addPackage(product.id, { barcodes: ["PACK-76"] });
    const actor = await getCurrentUser(owner.cookie.split("=")[1]);
    expect((await getPosCatalog(actor)).products.find((p) => p.id === product.id)?.barcodes).toEqual(["PIECE-1"]);
    const exact = await (await productsGet(req("GET", "/api/v1/products?barcode=PACK-76", owner.cookie))).json();
    expect(exact.total).toBe(0);
    const search = await (await productsGet(req("GET", "/api/v1/products?search=PACK-76", owner.cookie))).json();
    expect(search.items.map((p: { id: string }) => p.id)).toEqual([product.id]);
  });
});

describe("удаление штрихкода (G1)", () => {
  const removeBarcode = (id: string, code: string, cookie = owner.cookie) =>
    barcodeDelete(req("DELETE", `/api/v1/products/${id}/barcodes/${encodeURIComponent(code)}`, cookie), { params: Promise.resolve({ id, code: encodeURIComponent(code) }) });

  it("удаляет штрихкод товара и пишет в журнал; код освобождается", async () => {
    const product = await createProduct({ barcodes: ["4600000000017", "PIECE-1"] });
    const res = await removeBarcode(product.id, "PIECE-1");
    expect(res.status).toBe(200);
    expect((await db.query("SELECT code FROM barcodes WHERE product_id = $1", [product.id])).rows).toEqual([{ code: "4600000000017" }]);
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'product.barcode.delete'");
    expect(log.rows).toEqual([{ details: { name: "Памперсы 4", code: "PIECE-1" } }]);
    await createProduct({ name: "Другой", barcodes: ["PIECE-1"] });
  });

  it("кассир — 403; чужая организация, нет кода, код упаковки — 404", async () => {
    const product = await createProduct({ barcodes: ["PIECE-1"] });
    await addPackage(product.id, { barcodes: ["PACK-76"] });
    expect((await removeBarcode(product.id, "PIECE-1", await cashier(owner.tenantId))).status).toBe(403);
    const other = await registerOwner("beta@example.com");
    expect((await removeBarcode(product.id, "PIECE-1", other.cookie)).status).toBe(404);
    expect((await removeBarcode(product.id, "NOPE-1")).status).toBe(404);
    expect((await removeBarcode(product.id, "PACK-76")).status).toBe(404);
    expect((await db.query("SELECT count(*)::int AS n FROM barcodes")).rows[0].n).toBe(2);
  });
});
