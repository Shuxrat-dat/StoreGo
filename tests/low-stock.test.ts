import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as lowGet } from "@/app/api/v1/stock/low/route";
import { GET as stockGet } from "@/app/api/v1/stock/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { LOCALES } from "@/lib/i18n/config";
import { stockAlertMessages, type StockAlertKey } from "@/lib/i18n/stockalert-messages";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { DIGEST_MAX_LINES, formatLowStockDigest, formatQty, type LowStockItem } from "@/modules/notifications/digest";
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
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) => h(req(method, path, cookie, body));
const patchProduct = (id: string, cookie: string, body: unknown) =>
  productPatch(req("PATCH", `/api/v1/products/${id}`, cookie, body), { params: Promise.resolve({ id }) });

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

async function unitId(cookie: string, code: "pcs" | "kg") {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  return items.find((u: { code: string }) => u.code === code).id as string;
}

async function createProduct(cookie: string, name: string, opts: { unit?: "pcs" | "kg"; minStock?: string } = {}) {
  const unit = opts.unit ?? "pcs";
  return call(productsPost, "POST", "/api/v1/products", cookie, {
    name,
    unitId: await unitId(cookie, unit),
    salePrice: "15000",
    isWeighed: unit === "kg",
    ...(opts.minStock !== undefined ? { minStock: opts.minStock } : {}),
  });
}

async function productWith(cookie: string, name: string, minStock: string, qty?: string, unit: "pcs" | "kg" = "pcs") {
  const res = await createProduct(cookie, name, { unit, minStock });
  expect(res.status).toBe(201);
  const id = (await res.json()).id as string;
  // Нулевой приход не бывает (qty > 0): остаток 0 — это товар без прихода.
  if (qty !== undefined && qty !== "0") {
    const p = await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId: id, qty, unitCost: "100" }] });
    expect(p.status).toBe(201);
  }
  return id;
}

const lowList = async (cookie: string) =>
  (await (await call(lowGet, "GET", "/api/v1/stock/low", cookie)).json()) as {
    items: { productId: string; name: string; unitCode: string; qty: string; minStock: string }[];
    total: number;
  };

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

describe("минимальный остаток у товара", () => {
  it("по умолчанию 0; задаётся при создании и меняется", async () => {
    const plain = await (await createProduct(owner.cookie, "Без минимума")).json();
    expect(plain.minStock).toBe("0.000");

    const withMin = await (await createProduct(owner.cookie, "С минимумом", { minStock: "10" })).json();
    expect(withMin.minStock).toBe("10.000");

    // Штучный товар: дробный минимум не принимается.
    expect((await patchProduct(withMin.id, owner.cookie, { minStock: "25.5" })).status).toBe(422);
    const ok = await patchProduct(withMin.id, owner.cookie, { minStock: "25" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).minStock).toBe("25.000");
  });

  it.each([
    ["отрицательный", "-1"],
    ["не число", "abc"],
    ["больше трёх знаков", "1.2345"],
    ["слишком длинный", "123456789012"],
  ])("422: %s", async (_title, minStock) => {
    const res = await createProduct(owner.cookie, "Плохой минимум", { minStock });
    expect(res.status).toBe(422);
  });

  it("дробный минимум штучного товара — 422, весовому можно", async () => {
    expect((await createProduct(owner.cookie, "Штучный", { minStock: "2.5" })).status).toBe(422);
    const kg = await createProduct(owner.cookie, "Весовой", { unit: "kg", minStock: "2.5" });
    expect(kg.status).toBe(201);
    expect((await kg.json()).minStock).toBe("2.500");
  });

  it("минимум меняют только владелец и администратор: кассир и кладовщик — 403", async () => {
    const id = await productWith(owner.cookie, "Товар", "5");
    for (const role of ["CASHIER", "STOREKEEPER"] as const) {
      const cookie = await staff(owner.tenantId, role);
      expect((await patchProduct(id, cookie, { minStock: "7" })).status).toBe(403);
    }
    const admin = await staff(owner.tenantId, "ADMIN");
    expect((await patchProduct(id, admin, { minStock: "7" })).status).toBe(200);
  });
});

describe("список «мало на складе»", () => {
  it("остаток равен минимуму — в списке, больше — нет; минимум 0 не контролируется", async () => {
    await productWith(owner.cookie, "Ровно минимум", "10", "10");
    await productWith(owner.cookie, "Выше минимума", "10", "11");
    await productWith(owner.cookie, "Без минимума", "0", "0");
    const low = await lowList(owner.cookie);
    expect(low.items.map((i) => i.name)).toEqual(["Ровно минимум"]);
    expect(low.total).toBe(1);
    expect(low.items[0]).toMatchObject({ unitCode: "pcs", qty: "10.000", minStock: "10.000" });
  });

  it("товар без прихода попадает с остатком 0; неактивный — нет", async () => {
    await productWith(owner.cookie, "Без прихода", "5");
    const inactiveId = await productWith(owner.cookie, "Неактивный", "5");
    expect((await patchProduct(inactiveId, owner.cookie, { isActive: false })).status).toBe(200);
    const low = await lowList(owner.cookie);
    expect(low.items.map((i) => [i.name, i.qty])).toEqual([["Без прихода", "0.000"]]);
  });

  it("дробные количества и отрицательный остаток", async () => {
    await productWith(owner.cookie, "Сыр", "2.5", "2.499", "kg");
    await productWith(owner.cookie, "Мука", "2.5", "2.501", "kg");
    const negId = await productWith(owner.cookie, "Минус", "3", "5");
    await db.query("UPDATE stock_balances SET qty = -3 WHERE product_id = $1", [negId]);
    const low = await lowList(owner.cookie);
    expect(low.items.map((i) => [i.name, i.qty])).toEqual([
      ["Минус", "-3.000"],
      ["Сыр", "2.499"],
    ]);
  });

  it("порядок: большая нехватка выше, при равенстве — по названию", async () => {
    await productWith(owner.cookie, "Б товар", "10", "9");
    await productWith(owner.cookie, "А товар", "10", "9");
    await productWith(owner.cookie, "Нет вообще", "10", "0");
    const low = await lowList(owner.cookie);
    expect(low.items.map((i) => i.name)).toEqual(["Нет вообще", "А товар", "Б товар"]);
  });

  it("кладовщик и администратор видят список, кассир — 403, без сессии — 401", async () => {
    await productWith(owner.cookie, "Товар", "5", "1");
    expect((await call(lowGet, "GET", "/api/v1/stock/low", await staff(owner.tenantId, "STOREKEEPER"))).status).toBe(200);
    expect((await call(lowGet, "GET", "/api/v1/stock/low", await staff(owner.tenantId, "ADMIN"))).status).toBe(200);
    expect((await call(lowGet, "GET", "/api/v1/stock/low", await staff(owner.tenantId, "CASHIER"))).status).toBe(403);
    expect((await call(lowGet, "GET", "/api/v1/stock/low")).status).toBe(401);
  });

  it("видны только товары и остатки своего магазина и своего tenant", async () => {
    const id = await productWith(owner.cookie, "Свой товар", "10", "50");
    // В другом магазине того же tenant остаток большой, в своём магазине он маленький.
    const { rows: other } = await db.query("INSERT INTO stores (tenant_id, name, updated_at) VALUES ($1, 'Other', now()) RETURNING id", [owner.tenantId]);
    await db.query("UPDATE stock_balances SET qty = 1 WHERE product_id = $1", [id]);
    await db.query("INSERT INTO stock_balances (tenant_id, store_id, product_id, qty, updated_at) VALUES ($1, $2, $3, 100, now())", [owner.tenantId, other[0].id, id]);

    const stranger = await registerOwner("stranger@example.com");
    await productWith(stranger.cookie, "Чужой товар", "10", "1");

    const low = await lowList(owner.cookie);
    expect(low.items.map((i) => [i.name, i.qty])).toEqual([["Свой товар", "1.000"]]);
    const theirs = await lowList(stranger.cookie);
    expect(theirs.items.map((i) => i.name)).toEqual(["Чужой товар"]);
  });

  it("список остатков отдаёт minStock и признак low", async () => {
    await productWith(owner.cookie, "Мало", "10", "3");
    await productWith(owner.cookie, "Хватает", "10", "30");
    await productWith(owner.cookie, "Не контролируется", "0", "0");
    const { items } = await (await call(stockGet, "GET", "/api/v1/stock", owner.cookie)).json();
    const byName = Object.fromEntries(items.map((i: { name: string; low: boolean; minStock: string }) => [i.name, i]));
    expect(byName["Мало"]).toMatchObject({ low: true, minStock: "10.000" });
    expect(byName["Хватает"]).toMatchObject({ low: false });
    expect(byName["Не контролируется"]).toMatchObject({ low: false, minStock: "0.000" });
  });
});

describe("текст уведомления", () => {
  const item = (i: number, extra: Partial<LowStockItem> = {}): LowStockItem => ({
    productId: String(i),
    name: `Товар ${i}`,
    unitCode: "pcs",
    qty: "1.000",
    minStock: "10.000",
    ...extra,
  });

  it("формат количества: целые без нулей, дроби через запятую", () => {
    expect(formatQty("20.000")).toBe("20");
    expect(formatQty("1.500")).toBe("1,5");
    expect(formatQty("10.050")).toBe("10,05");
    expect(formatQty("-3.000")).toBe("-3");
    expect(formatQty("0.000")).toBe("0");
    expect(formatQty("100")).toBe("100");
  });

  it("заголовок, строки и хвост «ещё N» при более чем 30 товарах", () => {
    const items = Array.from({ length: DIGEST_MAX_LINES + 5 }, (_, i) => item(i));
    const d = formatLowStockDigest({ locale: "ru", storeName: "Барака", date: "21.10.2026", items })!;
    const lines = d.text.split("\n");
    expect(d.shown).toBe(DIGEST_MAX_LINES);
    expect(d.hidden).toBe(5);
    expect(lines).toHaveLength(1 + DIGEST_MAX_LINES + 1);
    expect(lines[0]).toBe("Склад: мало товара (Барака, 21.10.2026)");
    expect(lines[1]).toBe("Товар 0 — 1 шт (минимум 10)");
    expect(lines[lines.length - 1]).toBe("… и ещё 5");
  });

  it("узбекский текст, дробные количества и единицы", () => {
    const d = formatLowStockDigest({ locale: "uz-Latn", storeName: "Baraka", date: "21.10.2026", items: [item(1, { unitCode: "kg", qty: "2.499", minStock: "2.500" })] })!;
    expect(d.text.split("\n")).toEqual(["Ombor: tovar kam (Baraka, 21.10.2026)", "Товар 1 — 2,499 kg (minimum 2,5)"]);
    expect(d.hidden).toBe(0);
  });

  it("нет товаров — сообщения нет", () => {
    expect(formatLowStockDigest({ locale: "ru", storeName: "S", date: "d", items: [] })).toBeNull();
  });

  it("словарь: одинаковые ключи, плейсхолдеры и нет пустых строк", () => {
    const keys = Object.keys(stockAlertMessages.ru) as StockAlertKey[];
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(stockAlertMessages[locale]).sort()).toEqual([...keys].sort());
      for (const key of keys) {
        expect(stockAlertMessages[locale][key].trim()).not.toBe("");
        expect(placeholders(stockAlertMessages[locale][key])).toEqual(placeholders(stockAlertMessages.ru[key]));
      }
    }
  });
});
