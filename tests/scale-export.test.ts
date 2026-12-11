import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as scaleProductsGet } from "@/app/api/v1/equipment/scale/products/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { prisma } from "@/lib/db";
import { scaleMessages } from "@/lib/i18n/scale-messages";
import { hashToken } from "@/modules/auth/service";
import { scaleExportCsv, scaleExportYesPos } from "@/modules/equipment/scale-export";
import { getTestUrls } from "./test-env.cjs";

// Файл весовых товаров для весов (E5a): содержимое, формат CSV, права и изоляция магазинов.

const req = (cookie: string | undefined, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("файл для весов: без базы", () => {
  test("CSV: BOM, заголовок, цена без нулевых копеек, формулы и ; обезврежены", () => {
    const csv = scaleExportCsv([
      { plu: "1", name: "Мука", price: "9500.00" },
      { plu: "2", name: "=HYPERLINK(1)", price: "12000.50" },
      { plu: "3", name: 'Рис "Девзира"; 1 сорт', price: "30000.00" },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split("\r\n")).toEqual(["PLU;Name;Price", "1;Мука;9500", "2;'=HYPERLINK(1);12000.50", '3;"Рис ""Девзира""; 1 сорт";30000', ""]);
  });

  test("YesPOS scale.txt: как образец владельца — BOM, без заголовка, цена с пробелом, 17 колонок, CRLF", () => {
    const txt = scaleExportYesPos([
      { plu: "100", name: "Olma; kg", price: "15000.00" },
      { plu: "7", name: "Мука", price: "9500.50" },
    ]);
    expect(txt.charCodeAt(0)).toBe(0xfeff);
    expect(txt.slice(1)).toBe(
      "100;Olma kg;;15000 ;0;0;0;100;0;0;;01.01.01;0;7;11;0;01.01.2001\r\n7;Мука;;9500.50 ;0;0;0;7;0;0;;01.01.01;0;7;11;0;01.01.2001\r\n",
    );
    expect(scaleExportYesPos([])).toBe(String.fromCharCode(0xfeff));
  });

  test("тексты ru и uz-Latn с одинаковыми ключами", () => {
    expect(Object.keys(scaleMessages["uz-Latn"]).sort()).toEqual(Object.keys(scaleMessages.ru).sort());
  });
});

describe("файл для весов: с базой", () => {
  const { ownerUrl, dbName } = getTestUrls();
  let db: Client;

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

  async function createProduct(cookie: string, body: Record<string, unknown>) {
    const res = await productsPost(req(cookie, "POST", "/api/v1/products", body));
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  }

  const download = (cookie: string | undefined) => scaleProductsGet(req(cookie, "GET", "/api/v1/equipment/scale/products"));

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
  });

  // Response.text() убирает BOM, его наличие проверяет тест без базы.
  test("в файле только активные весовые товары с PLU, по номеру PLU", async () => {
    const owner = await registerOwner("owner@example.com");
    const kg = await unitId(owner.tenantId, "kg");
    const pcs = await unitId(owner.tenantId, "pcs");
    await createProduct(owner.cookie, { name: "Сахар", unitId: kg, isWeighed: true, plu: "12", salePrice: "14000" });
    await createProduct(owner.cookie, { name: "Мука", unitId: kg, isWeighed: true, plu: "3", salePrice: "9500.50" });
    await createProduct(owner.cookie, { name: "Рис без PLU", unitId: kg, isWeighed: true, salePrice: "30000" });
    await createProduct(owner.cookie, { name: "Молоко", unitId: pcs, salePrice: "12500" });
    const archived = await createProduct(owner.cookie, { name: "Старый товар", unitId: kg, isWeighed: true, plu: "7", salePrice: "5000" });
    await db.query("UPDATE products SET archived_at = now(), is_active = false WHERE id = $1", [archived]);

    const res = await download(owner.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toContain("scale-products.csv");
    expect(await res.text()).toBe("PLU;Name;Price\r\n3;Мука;9500.50\r\n12;Сахар;14000\r\n");
  });

  test("права и изоляция: кассир 403, без входа 401, товары другого магазина не попадают", async () => {
    const owner = await registerOwner("owner@example.com");
    await createProduct(owner.cookie, { name: "Сахар", unitId: await unitId(owner.tenantId, "kg"), isWeighed: true, plu: "12", salePrice: "14000" });
    expect((await download(await cashier(owner.tenantId))).status).toBe(403);
    expect((await download(undefined)).status).toBe(401);
    const other = await registerOwner("other@example.com");
    const res = await download(other.cookie);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("PLU;Name;Price\r\n");
  });
});
