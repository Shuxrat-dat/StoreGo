import net from "node:net";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as devicesGet } from "@/app/api/v1/printer/devices/route";
import { DELETE as printerDelete, GET as printerGet, PUT as printerPut } from "@/app/api/v1/printer/route";
import { POST as testPost } from "@/app/api/v1/printer/test/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { listWindowsPrinters, parsePrinterNames, PrinterError } from "@/modules/printing/device";
import { listInstalledPrinters, resolvePrinter } from "@/modules/printing/settings";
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

async function registerOwner(login: string, plan = "START") {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  await db.query("UPDATE tenants SET plan = $2 WHERE id = $1", [user.tenantId, plan]);
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string, storeId: user.storeId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "CASHIER" | "STOREKEEPER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

const put = (cookie: string, body: Record<string, unknown>) => call(printerPut, "PUT", "/api/v1/printer", cookie, body);
const status = async (cookie: string) => (await call(printerGet, "GET", "/api/v1/printer", cookie)).json();

let owner: Awaited<ReturnType<typeof registerOwner>>;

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

describe("список принтеров Windows", () => {
  it("имена: без BOM, пустых строк, повторов и управляющих знаков; не больше 50", () => {
    expect(parsePrinterNames("\uFEFFXprinter XP-80T\r\n\r\nMicrosoft Print to PDF\nXprinter XP-80T\n  \nbad\u0007name\n")).toEqual(["Xprinter XP-80T", "Microsoft Print to PDF"]);
    expect(parsePrinterNames(Array.from({ length: 80 }, (_, i) => `P${i}`).join("\n"))).toHaveLength(50);
    expect(parsePrinterNames("x".repeat(201))).toEqual([]);
  });

  it("читает вывод PowerShell; ошибка запуска — PrinterError без подробностей", async () => {
    const ok = (_f: string, _a: string[], _o: unknown, cb: (e: Error | null, out: string, err: string) => void) => {
      cb(null, "Xprinter XP-80T\r\n", "");
      return {} as never;
    };
    expect(await listWindowsPrinters(ok as never)).toEqual(["Xprinter XP-80T"]);
    const fail = (_f: string, _a: string[], _o: unknown, cb: (e: Error | null, out: string, err: string) => void) => {
      cb(new Error("C:\\secret\\path"), "", "");
      return {} as never;
    };
    await expect(listWindowsPrinters(fail as never)).rejects.toBeInstanceOf(PrinterError);
    await expect(listWindowsPrinters(fail as never)).rejects.not.toThrow(/secret/);
  });

  it("не Windows: список недоступен, ручной ввод; роли без права принтера — 403", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    const actor = { id: "a", tenantId: owner.tenantId, storeId: owner.storeId, storeName: "S", login: "a", fullName: "A", role: "ADMIN" as const };
    expect(await listInstalledPrinters(actor, "linux")).toEqual({ supported: false, items: [] });
    expect((await call(devicesGet, "GET", "/api/v1/printer/devices", admin)).status).not.toBe(403);
    for (const role of ["CASHIER", "STOREKEEPER"] as const) {
      expect((await call(devicesGet, "GET", "/api/v1/printer/devices", await staff(owner.tenantId, role))).status).toBe(403);
    }
    expect((await call(devicesGet, "GET", "/api/v1/printer/devices", "")).status).toBe(401);
  });
});

describe("настройки принтера магазина", () => {
  it("без настроек работает .env (по умолчанию выключено); сохранённые важнее .env; сброс возвращает .env", async () => {
    expect(await status(owner.cookie)).toMatchObject({ source: "env", saved: null, mode: "off" });

    const saved = await put(owner.cookie, { mode: "windows", name: "Xprinter XP-80T", codepage: 1251, drawer: true });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ source: "db", mode: "windows", target: "Xprinter XP-80T", codepage: 1251, drawer: true, problem: null });
    expect((await status(owner.cookie)).saved).toEqual({ mode: "windows", name: "Xprinter XP-80T", port: 9100, codepage: 1251, drawer: true });

    // Настройки базы важнее .env, для другого магазина без настроек работает .env.
    const env = { PRINTER_MODE: "network", PRINTER_HOST: "192.168.1.50" };
    const mine = await resolvePrinter(owner.tenantId, owner.storeId, env);
    expect(mine).toMatchObject({ source: "db", config: { mode: "windows", name: "Xprinter XP-80T" } });
    const other = await registerOwner("other@example.com");
    expect(await resolvePrinter(other.tenantId, other.storeId, env)).toMatchObject({ source: "env", config: { mode: "network", host: "192.168.1.50" } });

    const reset = await call(printerDelete, "DELETE", "/api/v1/printer", owner.cookie);
    expect(await reset.json()).toMatchObject({ source: "env", saved: null, mode: "off" });
    expect((await db.query("SELECT count(*)::int AS n FROM device_settings")).rows[0].n).toBe(0);
  });

  it("сетевой принтер сохраняется с портом; повторное сохранение заменяет, а не дублирует", async () => {
    expect((await put(owner.cookie, { mode: "network", host: "192.168.1.50", port: 9100 })).status).toBe(200);
    expect(await (await put(owner.cookie, { mode: "network", host: "printer.local", port: 9101 })).json()).toMatchObject({ mode: "network", target: "printer.local:9101" });
    expect((await db.query("SELECT count(*)::int AS n FROM device_settings")).rows[0].n).toBe(1);
  });

  it("неверные настройки отклоняются и не сохраняются", async () => {
    const bad = async (body: Record<string, unknown>) => expect((await put(owner.cookie, body)).status).toBe(422);
    await bad({ mode: "windows" }); // нет имени
    await bad({ mode: "windows", name: "bad\nname" });
    await bad({ mode: "network" }); // нет адреса
    await bad({ mode: "network", host: "bad host!" });
    await bad({ mode: "network", host: "192.168.1.50", port: 70000 });
    await bad({ mode: "windows", name: "X", codepage: 437 });
    await bad({ mode: "usb" });
    const reason = (await (await put(owner.cookie, { mode: "windows" })).json()).error.details;
    expect(reason).toMatchObject({ reason: "PRINTER_SETTINGS", problem: expect.stringContaining("PRINTER_NAME") });
    expect((await db.query("SELECT count(*)::int AS n FROM device_settings")).rows[0].n).toBe(0);
  });

  it("менять и смотреть могут владелец и администратор; кассир и кладовщик — 403; без входа — 401", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    expect((await put(admin, { mode: "off" })).status).toBe(200);
    for (const role of ["CASHIER", "STOREKEEPER"] as const) {
      const cookie = await staff(owner.tenantId, role);
      expect((await put(cookie, { mode: "off" })).status).toBe(403);
      expect((await call(printerDelete, "DELETE", "/api/v1/printer", cookie)).status).toBe(403);
      expect((await call(printerGet, "GET", "/api/v1/printer", cookie)).status).toBe(403);
    }
    expect((await put("", { mode: "off" })).status).toBe(401);
  });

  it("настройки магазина невидимы другому магазину", async () => {
    await put(owner.cookie, { mode: "windows", name: "Xprinter XP-80T" });
    const other = await registerOwner("other@example.com");
    expect(await status(other.cookie)).toMatchObject({ source: "env", saved: null });
  });
});

describe("печать по сохранённым настройкам", () => {
  it("тестовая печать уходит на принтер, заданный в разделе «Оборудование», а не в .env", async () => {
    const received: Buffer[] = [];
    const server = net.createServer((socket) => {
      socket.on("data", (d) => received.push(d));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      // Пока принтер не выбран, прямая печать выключена.
      const off = await call(testPost, "POST", "/api/v1/printer/test", owner.cookie, { width: "80", locale: "ru" });
      expect(off.status).toBe(409);
      expect((await off.json()).error.details.reason).toBe("PRINTER_OFF");

      expect((await put(owner.cookie, { mode: "network", host: "127.0.0.1", port })).status).toBe(200);
      const res = await call(testPost, "POST", "/api/v1/printer/test", owner.cookie, { width: "80", locale: "ru" });
      expect(res.status).toBe(200);
      await new Promise((r) => setTimeout(r, 100));
      const bytes = Buffer.concat(received);
      expect(bytes.length).toBeGreaterThan(20);
      expect(bytes.includes(Buffer.from("StoreGo"))).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
