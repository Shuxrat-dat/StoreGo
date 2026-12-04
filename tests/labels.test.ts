import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { PUT as scalePut } from "@/app/api/v1/equipment/scale/route";
import { POST as labelBarcodePost } from "@/app/api/v1/products/[id]/label-barcode/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { DEFAULT_LABEL_SIZE, labelLayout, parseLabelSize } from "@/components/labels/label-layout";
import { isEan13 } from "@/lib/barcode-svg";
import { prisma } from "@/lib/db";
import { labelMessages } from "@/lib/i18n/label-messages";
import { parseWeighted, type WeightedProfile } from "@/lib/weighted-barcode";
import { getCurrentUser, hashToken } from "@/modules/auth/service";
import { getProductLabel, makeInternalEan13 } from "@/modules/labels/service";
import { getTestUrls } from "./test-env.cjs";

// Этикетки на товар (E4): данные этикетки, создание штрихкода, размеры, права и изоляция магазинов.

const json = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

// Весовая этикетка «2 + PLU(6) + вес(5) + контрольная».
const scaleProfile: WeightedProfile = { prefix: "2", length: 13, pluStart: 1, pluLength: 6, valueStart: 7, valueLength: 5, valueKind: "weight", divisor: 1000, checkDigit: true };

describe("этикетки: без базы", () => {
  test("внутренний штрихкод — EAN-13 с префиксом 20–29", () => {
    const code = makeInternalEan13([]);
    expect(code && isEan13(code)).toBe(true);
    expect(code!.startsWith("29")).toBe(true);
  });

  test("код, похожий на весовую этикетку магазина, не создаётся", () => {
    const profile29: WeightedProfile = { ...scaleProfile, prefix: "29" };
    const code = makeInternalEan13([profile29]);
    expect(code && isEan13(code)).toBe(true);
    expect(code!.startsWith("29")).toBe(false);
    expect(parseWeighted(code!, profile29)).toBeNull();
    // Весы с префиксом «2» занимают все внутренние коды 20–29: штрихкод не создаётся, ошибка вместо подмены товара.
    expect(makeInternalEan13([scaleProfile])).toBeNull();
  });

  test("размер этикетки: неверное значение из браузера -> по умолчанию", () => {
    expect(parseLabelSize(null)).toEqual(DEFAULT_LABEL_SIZE);
    expect(parseLabelSize("{bad")).toEqual(DEFAULT_LABEL_SIZE);
    expect(parseLabelSize(JSON.stringify({ width: "80", heightMm: 50 }))).toEqual({ width: "80", heightMm: 50 });
    expect(parseLabelSize(JSON.stringify({ width: "100", heightMm: 5 }))).toEqual({ width: "58", heightMm: 40 });
  });

  test.each(["58", "80"] as const)("штрихкод помещается в ширину %s мм, модуль — целое число точек 203 dpi", (width) => {
    for (const code of ["4601234567893", "ABC-12345678", "1234567890123456"]) {
      const layout = labelLayout({ width, heightMm: 40 }, code);
      const bc = layout.barcode!;
      const total = bc.modules.length + bc.quiet * 2;
      expect(total * bc.moduleMm).toBeLessThanOrEqual(layout.widthMm - layout.padXMm * 2);
      expect(Number.isInteger(bc.moduleMm / 0.125)).toBe(true);
    }
    expect(labelLayout({ width, heightMm: 40 }, null).barcode).toBeNull();
  });

  test.each(["58", "80"] as const)("ширина %s мм: длинное название магазина и крупная цена помещаются в строку", (width) => {
    const texts = { store: "NURBEK MARKET ОПТОМ ВА ЧАКАНА САВДО", price: "12 500 000", currency: "UZS/кг", number: "123456" };
    const layout = labelLayout({ width, heightMm: 40 }, "4601234567893", texts);
    const usable = layout.widthMm - layout.padXMm * 2;
    expect(texts.store.length * 0.68 * layout.storeMm).toBeLessThanOrEqual(usable + 0.001);
    expect(texts.price.length * 0.58 * layout.priceMm + texts.currency.length * 0.68 * layout.currencyMm).toBeLessThan(usable);
    const bc = layout.barcode!;
    const barcodeMm = (bc.modules.length + bc.quiet * 2) * bc.moduleMm;
    expect(barcodeMm + texts.number.length * 0.58 * layout.numberMm).toBeLessThan(usable);
  });

  test("тексты ru и uz-Latn с одинаковыми ключами и без пустых строк", () => {
    expect(Object.keys(labelMessages["uz-Latn"]).sort()).toEqual(Object.keys(labelMessages.ru).sort());
    for (const dict of Object.values(labelMessages)) for (const v of Object.values(dict)) expect(v.trim()).not.toBe("");
  });
});

describe("этикетки: с базой", () => {
  const { ownerUrl, dbName } = getTestUrls();
  let db: Client;
  let owner: { cookie: string; tenantId: string };
  let kg: string;
  let pcs: string;

  async function registerOwner(login: string) {
    const res = await registerRoute(
      new Request("http://localhost/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
      }),
    );
    expect(res.status).toBe(201);
    const { user } = await res.json();
    return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
  }

  async function cashier(tenantId: string) {
    const { rows } = await db.query(
      `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
       VALUES ($1, $2, 'x', 'Cashier', 'CASHIER'::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
      [tenantId, `cashier-${tenantId.slice(0, 6)}@example.com`],
    );
    const token = `token-cashier-${tenantId}`;
    await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
    return `session=${token}`;
  }

  const unitId = async (tenantId: string, code: string) => (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = $2", [tenantId, code])).rows[0].id as string;
  const userOf = (cookie: string) => getCurrentUser(cookie.replace("session=", ""));

  async function createProduct(cookie: string, body: Record<string, unknown>) {
    const res = await productsPost(json(cookie, "POST", "/api/v1/products", body));
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  }

  const generate = (cookie: string | undefined, id: string) =>
    labelBarcodePost(json(cookie, "POST", `/api/v1/products/${id}/label-barcode`), { params: Promise.resolve({ id }) });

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
    owner = await registerOwner("owner@example.com");
    kg = await unitId(owner.tenantId, "kg");
    pcs = await unitId(owner.tenantId, "pcs");
  });

  test("весовой товар: название, цена за кг, PLU и EAN-13 из нескольких штрихкодов", async () => {
    const id = await createProduct(owner.cookie, { name: "Мука 1 сорт", unitId: kg, isWeighed: true, plu: "12", salePrice: "9500", barcodes: ["MUKA-1", "4601234567893"] });
    const label = await getProductLabel(await userOf(owner.cookie), id);
    expect(label).toEqual({ productId: id, storeName: "Store", name: "Мука 1 сорт", barcode: "4601234567893", plu: "12", isWeighed: true, price: "9500.00", unitCode: "kg" });
  });

  test("штучный товар без штрихкода: создаётся EAN-13, повторный вызов возвращает тот же код", async () => {
    const id = await createProduct(owner.cookie, { name: "Сахар 1 кг", unitId: pcs, salePrice: "14000" });
    const user = await userOf(owner.cookie);
    const before = await getProductLabel(user, id);
    expect(before.barcode).toBeNull();
    expect(before.plu).toBeNull();
    expect(before.unitCode).toBe("pcs");

    const first = await generate(owner.cookie, id);
    expect(first.status).toBe(201);
    const { code, created } = await first.json();
    expect(created).toBe(true);
    expect(isEan13(code)).toBe(true);
    expect((await getProductLabel(user, id)).barcode).toBe(code);

    const again = await generate(owner.cookie, id);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ productId: id, code, created: false });
    expect((await db.query("SELECT count(*)::int AS n FROM barcodes WHERE product_id = $1", [id])).rows[0].n).toBe(1);
  });

  test("весы с префиксом «2» занимают все внутренние коды: 409, штрихкод не создаётся", async () => {
    const scaleLabel = (plu: string, grams: string) => {
      const body = `2${plu}${grams}`;
      let sum = 0;
      for (let i = body.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(body[i]) * w;
      return body + ((10 - (sum % 10)) % 10);
    };
    const samples = [
      { code: scaleLabel("000123", "01250"), value: "1.25" },
      { code: scaleLabel("004567", "00780"), value: "0.78" },
    ];
    expect((await scalePut(json(owner.cookie, "PUT", "/api/v1/equipment/scale", { profile: scaleProfile, samples }))).status).toBe(200);
    const id = await createProduct(owner.cookie, { name: "Рис", unitId: pcs, salePrice: "15000" });
    const res = await generate(owner.cookie, id);
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.reason).toBe("BARCODE_GENERATION_FAILED");
  });

  test("права и изоляция: кассир 403, без входа 401, чужой товар 404", async () => {
    const id = await createProduct(owner.cookie, { name: "Соль", unitId: pcs, salePrice: "3000" });
    expect((await generate(await cashier(owner.tenantId), id)).status).toBe(403);
    expect((await generate(undefined, id)).status).toBe(401);
    const other = await registerOwner("other@example.com");
    expect((await generate(other.cookie, id)).status).toBe(404);
    await expect(getProductLabel(await userOf(other.cookie), id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await db.query("SELECT count(*)::int AS n FROM barcodes")).rows[0].n).toBe(0);
  });
});
