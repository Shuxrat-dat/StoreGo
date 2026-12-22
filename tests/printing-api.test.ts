import { randomUUID } from "node:crypto";
import net from "node:net";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as printerGet } from "@/app/api/v1/printer/route";
import { POST as drawerPost } from "@/app/api/v1/printer/drawer/route";
import { POST as testPost } from "@/app/api/v1/printer/test/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as printPost } from "@/app/api/v1/sales/[id]/print/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

function req(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function registerOwner(login: string) {
  const res = await registerRoute(req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Магазин Барака", fullName: "Owner", login, password: "correct-horse-battery" }));
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

let counter = 0;
async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  counter += 1;
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${counter}@example.com`, `${role} ${counter}`, role],
  );
  const token = `token-${role}-${counter}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

// Продажа: 2 шт по 12 500. Возвращает id чека.
async function makeSale(cookie: string, payment: "CASH" | "CARD" = "CASH") {
  const units = (await (await unitsGet(req("GET", "/api/v1/units", cookie))).json()).items as { id: string; code: string }[];
  const product = await productsPost(req("POST", "/api/v1/products", cookie, { name: `Молоко ${randomUUID().slice(0, 4)}`, unitId: units.find((u) => u.code === "pcs")!.id, salePrice: "12500", minStock: "0" }));
  expect(product.status).toBe(201);
  const productId = (await product.json()).id as string;
  expect((await purchasesPost(req("POST", "/api/v1/purchases", cookie, { items: [{ productId, qty: "20", unitCost: "100" }] }))).status).toBe(201);
  const registerId = (await (await registersGet(req("GET", "/api/v1/registers", cookie))).json())[0].id;
  const shift = await openPost(req("POST", "/api/v1/shifts/open", cookie, { registerId, openingCash: "0" }));
  expect(shift.status).toBe(201);
  const shiftId = (await shift.json()).id as string;
  const sale = await salesPost(req("POST", "/api/v1/sales", cookie, { clientUuid: randomUUID(), shiftId, items: [{ productId, qty: "2", unitPrice: "12500.00" }], payments: [{ method: payment, amount: "25000.00" }] }));
  expect(sale.status).toBe(201);
  return (await sale.json()).id as string;
}

const print = (cookie: string | undefined, saleId: string, body: unknown = {}) => printPost(req("POST", `/api/v1/sales/${saleId}/print`, cookie, body), { params: Promise.resolve({ id: saleId }) });

// «Принтер»: локальный TCP-сервер, собирает полученные байты.
let printerServer: net.Server;
let printerPort = 0;
let received: Buffer[] = [];
const lastJob = () => received[received.length - 1] ?? Buffer.alloc(0);
const text = (b: Buffer) => b.toString("latin1");

const ENV_KEYS = ["PRINTER_MODE", "PRINTER_HOST", "PRINTER_PORT", "PRINTER_NAME", "PRINTER_DRAWER", "PRINTER_CODEPAGE"] as const;
const saved: Record<string, string | undefined> = {};
const useNetworkPrinter = (extra: Record<string, string> = {}) => {
  process.env.PRINTER_MODE = "network";
  process.env.PRINTER_HOST = "127.0.0.1";
  process.env.PRINTER_PORT = String(printerPort);
  for (const [k, v] of Object.entries(extra)) process.env[k] = v;
};
const waitJob = async (count: number) => {
  for (let i = 0; i < 50 && received.length < count; i++) await new Promise((r) => setTimeout(r, 20));
};

let owner: { cookie: string; tenantId: string };

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  printerServer = net.createServer((s) => {
    const chunks: Buffer[] = [];
    s.on("data", (d) => chunks.push(d));
    s.on("end", () => {
      received.push(Buffer.concat(chunks));
      s.end();
    });
  });
  await new Promise<void>((r) => printerServer.listen(0, "127.0.0.1", () => r()));
  printerPort = (printerServer.address() as net.AddressInfo).port;
});

beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  received = [];
  for (const k of ENV_KEYS) delete process.env[k];
  owner = await registerOwner("owner@example.com");
});

afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await new Promise<void>((r) => printerServer.close(() => r()));
  await db.end();
  await prisma.$disconnect();
});

describe("печать чека напрямую: выключено по умолчанию", () => {
  it("без PRINTER_MODE ответ 409 PRINTER_OFF: касса печатает через браузер", async () => {
    const saleId = await makeSale(owner.cookie);
    const res = await print(owner.cookie, saleId);
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.reason).toBe("PRINTER_OFF");
    expect(received).toHaveLength(0);
  });

  it("неверные настройки не ломают кассу: PRINTER_OFF с пояснением", async () => {
    const saleId = await makeSale(owner.cookie);
    process.env.PRINTER_MODE = "network";
    const res = await print(owner.cookie, saleId);
    expect(res.status).toBe(409);
    const { error } = await res.json();
    expect(error.details.reason).toBe("PRINTER_OFF");
    expect(error.details.problem).toContain("PRINTER_HOST");
  });
});

describe("печать чека напрямую: сетевой принтер", () => {
  it("чек уходит на принтер: кодировка CP866, без строк «StoreGo» и «НЕ ФИСКАЛЬНЫЙ» (D98), сумма, обрезка; сдача из запроса", async () => {
    useNetworkPrinter();
    const saleId = await makeSale(owner.cookie);
    const res = await print(owner.cookie, saleId, { width: "58", locale: "ru", change: "5000" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, drawerOpened: false });
    await waitJob(1);
    const job = lastJob();
    expect([...job.subarray(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x74, 17]);
    expect(job.includes(Buffer.from([0x1d, 0x56, 0x42, 0x00]))).toBe(true);
    // «НЕ ФИСКАЛЬНЫЙ» в CP866 (Н=0x8D, Е=0x85) на бумаге не печатается — решение владельца D98.
    expect(job.includes(Buffer.from([0x8d, 0x85, 0x20, 0x94, 0x88, 0x91, 0x8a]))).toBe(false);
    expect(text(job)).not.toContain("StoreGo");
    expect(text(job)).toContain("25 000");
    expect(text(job)).toContain("30 000");
    // Ящик не открывается: PRINTER_DRAWER не включён.
    expect(job.includes(Buffer.from([0x1b, 0x70, 0x00]))).toBe(false);
  });

  it("ящик открывается после наличной продажи при PRINTER_DRAWER=on, но не при копии", async () => {
    useNetworkPrinter({ PRINTER_DRAWER: "on" });
    const cashSale = await makeSale(owner.cookie, "CASH");
    expect((await (await print(owner.cookie, cashSale)).json()).drawerOpened).toBe(true);
    await waitJob(1);
    expect(lastJob().subarray(-5)).toEqual(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]));

    expect((await (await print(owner.cookie, cashSale, { copy: true })).json()).drawerOpened).toBe(false);
    await waitJob(2);
    expect(lastJob().includes(Buffer.from([0x1b, 0x70, 0x00]))).toBe(false);
  });

  it("кодировка CP1251 и ширина ленты берутся из настроек и запроса", async () => {
    useNetworkPrinter({ PRINTER_CODEPAGE: "1251" });
    const saleId = await makeSale(owner.cookie);
    expect((await print(owner.cookie, saleId, { width: "80" })).status).toBe(200);
    await waitJob(1);
    expect([...lastJob().subarray(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x74, 46]);
  });

  it("принтер недоступен: 409 PRINTER_FAILED с типом сбоя, чек остаётся проведённым", async () => {
    process.env.PRINTER_MODE = "network";
    process.env.PRINTER_HOST = "127.0.0.1";
    process.env.PRINTER_PORT = "1"; // порт, на котором никто не слушает
    const saleId = await makeSale(owner.cookie);
    const res = await print(owner.cookie, saleId);
    expect(res.status).toBe(409);
    const { error } = await res.json();
    expect(error.details).toMatchObject({ reason: "PRINTER_FAILED", kind: "CONNECT" });
    expect(JSON.stringify(error)).not.toContain("password");
    expect((await db.query("SELECT count(*)::int AS n FROM sales")).rows[0].n).toBe(1);
  });
});

describe("печать чека напрямую: права и изоляция магазинов", () => {
  it("без входа — 401; кладовщик — 403; неверные данные — 422 (и лишние поля тоже)", async () => {
    useNetworkPrinter();
    const saleId = await makeSale(owner.cookie);
    expect((await print(undefined, saleId)).status).toBe(401);
    expect((await print(await staff(owner.tenantId, "STOREKEEPER"), saleId)).status).toBe(403);
    for (const body of [{ width: "100" }, { locale: "en" }, { change: "-5" }, { change: "1.5" }, { copy: "yes" }, { admin: true }]) {
      expect((await print(owner.cookie, saleId, body)).status).toBe(422);
    }
    expect(received).toHaveLength(0);
  });

  it("кассир печатает свои чеки, чужие чеки другой смены — нет", async () => {
    useNetworkPrinter();
    const saleId = await makeSale(owner.cookie);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect([403, 404]).toContain((await print(cashier, saleId)).status);
    expect(received).toHaveLength(0);
    expect((await print(owner.cookie, saleId)).status).toBe(200);
  });

  it("чек другого магазина не печатается: 404 и ничего не уходит на принтер", async () => {
    useNetworkPrinter();
    const saleId = await makeSale(owner.cookie);
    const other = await registerOwner("other@example.com");
    const res = await print(other.cookie, saleId);
    expect([403, 404]).toContain(res.status);
    await new Promise((r) => setTimeout(r, 100));
    expect(received).toHaveLength(0);
    expect((await print(owner.cookie, randomUUID())).status).toBe(404);
  });
});

describe("страница «Принтер»: состояние, тестовая печать, ящик", () => {
  it("состояние видят владелец и администратор; кассир и кладовщик — нет", async () => {
    useNetworkPrinter({ PRINTER_DRAWER: "on" });
    const status = await (await printerGet(req("GET", "/api/v1/printer", owner.cookie))).json();
    // Настройки из .env продолжают работать (источник env); сохранённых в разделе «Оборудование» нет.
    expect(status).toEqual({ source: "env", saved: null, mode: "network", target: `127.0.0.1:${printerPort}`, codepage: 866, drawer: true, problem: null });
    expect((await printerGet(req("GET", "/api/v1/printer", await staff(owner.tenantId, "ADMIN")))).status).toBe(200);
    expect((await printerGet(req("GET", "/api/v1/printer", await staff(owner.tenantId, "CASHIER")))).status).toBe(403);
    expect((await printerGet(req("GET", "/api/v1/printer", await staff(owner.tenantId, "STOREKEEPER")))).status).toBe(403);
    expect((await printerGet(req("GET", "/api/v1/printer"))).status).toBe(401);
  });

  it("режим выключен: состояние «off», тест и ящик — 409 PRINTER_OFF", async () => {
    expect(await (await printerGet(req("GET", "/api/v1/printer", owner.cookie))).json()).toMatchObject({ mode: "off", target: null });
    for (const route of [testPost, drawerPost]) {
      const res = await route(req("POST", "/api/v1/printer/x", owner.cookie, {}));
      expect(res.status).toBe(409);
      expect((await res.json()).error.details.reason).toBe("PRINTER_OFF");
    }
  });

  it("тестовая печать уходит на принтер со всеми буквами; ящик — только импульс", async () => {
    useNetworkPrinter();
    expect((await testPost(req("POST", "/api/v1/printer/test", owner.cookie, { width: "58" }))).status).toBe(200);
    await waitJob(1);
    expect(text(lastJob())).toContain("StoreGo: TEST");
    expect(lastJob().includes(Buffer.from([0x80, 0x81, 0x82]))).toBe(true); // АБВ в CP866

    expect((await drawerPost(req("POST", "/api/v1/printer/drawer", owner.cookie))).status).toBe(200);
    await waitJob(2);
    expect([...lastJob()]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });

  it("кассир не может печатать тест и открывать ящик", async () => {
    useNetworkPrinter();
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await testPost(req("POST", "/api/v1/printer/test", cashier, {}))).status).toBe(403);
    expect((await drawerPost(req("POST", "/api/v1/printer/drawer", cashier))).status).toBe(403);
    expect((await testPost(req("POST", "/api/v1/printer/test", owner.cookie, { width: "70" }))).status).toBe(422);
    await new Promise((r) => setTimeout(r, 100));
    expect(received).toHaveLength(0);
  });
});
