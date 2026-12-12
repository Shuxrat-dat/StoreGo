import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as syncGet } from "@/app/api/v1/equipment/scale/sync/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { prisma } from "@/lib/db";
import { scaleSyncMessages } from "@/lib/i18n/scale-sync-messages";
import { authorizeScaleSync } from "@/modules/equipment/scale-sync";
import { fetchList, readConfig, runSync, SyncError, type Deps, type SyncConfig } from "../scripts/scale-sync/lib";
import { getTestUrls } from "./test-env.cjs";

// Выгрузка весовых товаров по токену (D104, шаг 3): сервер (токен, журнал, изоляция) и программа scripts/scale-sync.

const TOKEN = randomBytes(32).toString("hex");
const HASH = createHash("sha256").update(TOKEN).digest("hex");
const UUID = "11111111-1111-4111-8111-111111111111";
const env = { SCALE_SYNC_TOKEN_SHA256: HASH, SCALE_SYNC_TENANT_ID: UUID, SCALE_SYNC_USER_ID: UUID };

describe("токен выгрузки для весов: без базы", () => {
  test("верный токен даёт магазин и пользователя, чужой и пустой — 401, без настройки сервера — 403", () => {
    expect(authorizeScaleSync(`Bearer ${TOKEN}`, env)).toEqual({ tenantId: UUID, userId: UUID });
    for (const header of [null, "", "Bearer", `Bearer ${TOKEN.slice(1)}`, `bearer ${TOKEN}`, `Bearer ${"a".repeat(64)}`, `Basic ${TOKEN}`]) {
      expect(() => authorizeScaleSync(header, env)).toThrow(expect.objectContaining({ code: "UNAUTHENTICATED" }));
    }
    expect(() => authorizeScaleSync(`Bearer ${TOKEN}`, {})).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => authorizeScaleSync(`Bearer ${TOKEN}`, { ...env, SCALE_SYNC_TENANT_ID: "x" })).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  test("тексты программы: ru и uz-Latn с одинаковыми ключами", () => {
    expect(Object.keys(scaleSyncMessages["uz-Latn"]).sort()).toEqual(Object.keys(scaleSyncMessages.ru).sort());
  });
});

describe("программа scale-sync: без базы", () => {
  let dir: string;
  const out = () => path.join(dir, "scale.txt");
  const config = (over: Partial<SyncConfig> = {}): SyncConfig => ({ url: "http://store.local:3000", token: TOKEN, out: out(), locale: "ru", options: {}, ...over });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const deps = (fetchFn: typeof fetch, log: string[] = []): Deps => ({ fetch: fetchFn, sleep: async () => undefined, log: (l) => log.push(l) });
  const list = { items: [{ plu: "9999", name: "TEST kg", price: "1000.00" }], withoutPlu: [] as string[] };

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "scale-sync-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("настройки: обязательные, значения по умолчанию и проверка", () => {
    expect(() => readConfig({})).toThrow(expect.objectContaining({ key: "err.config", vars: { names: "SCALE_SYNC_TOKEN, SCALE_SYNC_OUT" } }));
    const ok = readConfig({ SCALE_SYNC_TOKEN: TOKEN, SCALE_SYNC_OUT: "x.txt" });
    expect(ok).toMatchObject({ url: "http://localhost:3000", locale: "ru", options: { priceMultiplier: undefined, encoding: undefined, maxNameLength: undefined } });
    expect(readConfig({ SCALE_SYNC_TOKEN: TOKEN, SCALE_SYNC_OUT: "x", SCALE_SYNC_PRICE_MULTIPLIER: "100", SCALE_SYNC_ENCODING: "win1251", SCALE_SYNC_MAX_NAME_LENGTH: "24" }).options).toEqual({
      priceMultiplier: "100",
      encoding: "win1251",
      maxNameLength: 24,
    });
    for (const bad of [{ SCALE_SYNC_ENCODING: "koi8" }, { SCALE_SYNC_PRICE_MULTIPLIER: "-1" }, { SCALE_SYNC_MAX_NAME_LENGTH: "0" }, { SCALE_SYNC_LOCALE: "en" }]) {
      expect(() => readConfig({ SCALE_SYNC_TOKEN: TOKEN, SCALE_SYNC_OUT: "x", ...bad })).toThrow(SyncError);
    }
  });

  test("файл записывается атомарно, без временных файлов, байты как в примере владельца; токен уходит заголовком", async () => {
    const calls: [string, RequestInit][] = [];
    const fetchFn = (async (url: string, init: RequestInit) => (calls.push([url, init]), json(list))) as unknown as typeof fetch;
    const log: string[] = [];
    const r = await runSync(config(), deps(fetchFn, log));
    expect(r.written).toBe(1);
    expect(readFileSync(out()).equals(Buffer.from("﻿9999;TEST kg;;1000 ;0;0;0;9999;0;0;;01.01.01;0;7;11;0;01.01.2001\r\n", "utf8"))).toBe(true);
    expect(readdirSync(dir)).toEqual(["scale.txt"]);
    expect(calls[0][0]).toBe("http://store.local:3000/api/v1/equipment/scale/sync");
    expect((calls[0][1].headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(log).toEqual([`Готово: записано товаров 1. Файл: ${out()}`]);
    expect(log.join("\n")).not.toContain(TOKEN);
  });

  test("отчёт: пропущенные и предупреждения простыми словами; товары без PLU перечислены", async () => {
    const fetchFn = (async () =>
      json({
        items: [
          { plu: "1", name: "Мука", price: "0.00" },
          { plu: "1", name: "Рис", price: "5.00" },
        ],
        withoutPlu: ["Сахар"],
      })) as unknown as typeof fetch;
    const log: string[] = [];
    await runSync(config(), deps(fetchFn, log));
    expect(log).toEqual([
      "Пропущен «Рис»: PLU 1 уже занят другим товаром.",
      "Внимание: у «Мука» (PLU 1) цена 0.",
      "Весовые товары без PLU (в файл не попали): Сахар",
      `Готово: записано товаров 1. Файл: ${out()}`,
    ]);
  });

  test("пустой список не затирает старый файл", async () => {
    writeFileSync(out(), "старый файл");
    const log: string[] = [];
    const r = await runSync(config(), deps((async () => json({ items: [], withoutPlu: [] })) as unknown as typeof fetch, log));
    expect(r.written).toBe(0);
    expect(readFileSync(out(), "utf8")).toBe("старый файл");
    expect(log[0]).toContain("Файл не изменён");
  });

  test("сбой сети: три попытки, потом понятная ошибка; после сбоя успех записывает файл", async () => {
    let n = 0;
    const flaky = (async () => {
      if (++n < 3) throw new Error("ECONNREFUSED");
      return json(list);
    }) as unknown as typeof fetch;
    const log: string[] = [];
    expect((await runSync(config(), deps(flaky, log))).written).toBe(1);
    expect(n).toBe(3);
    expect(log[0]).toContain("попытка 1 из 3");

    const dead = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    await expect(fetchList(config(), deps(dead))).rejects.toMatchObject({ key: "err.networkFinal" });
  });

  test("401, 403 и 500 не повторяются и не меняют файл; мусорный ответ отклоняется", async () => {
    writeFileSync(out(), "старый файл");
    for (const [status, key] of [[401, "err.auth"], [403, "err.notConfigured"], [500, "err.server"]] as const) {
      let calls = 0;
      const f = (async () => (calls++, json({}, status))) as unknown as typeof fetch;
      await expect(runSync(config(), deps(f))).rejects.toMatchObject({ key });
      expect(calls).toBe(1);
    }
    await expect(runSync(config(), deps((async () => json({ items: "нет" })) as unknown as typeof fetch))).rejects.toMatchObject({ key: "err.badResponse" });
    expect(readFileSync(out(), "utf8")).toBe("старый файл");
  });

  test("нет папки для файла: понятная ошибка, временный файл не остаётся", async () => {
    await expect(runSync(config({ out: path.join(dir, "нет", "scale.txt") }), deps((async () => json(list)) as unknown as typeof fetch))).rejects.toMatchObject({ key: "err.write" });
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("выгрузка по токену: сервер с базой", () => {
  const { ownerUrl, dbName } = getTestUrls();
  let db: Client;
  const saved = { ...process.env };

  const get = (header?: string) =>
    syncGet(new Request("http://localhost/api/v1/equipment/scale/sync", { headers: header ? { authorization: header } : {} }));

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
    return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string, userId: user.id as string };
  }

  async function addProduct(cookie: string, tenantId: string, body: Record<string, unknown>) {
    const unit = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'kg'", [tenantId])).rows[0].id as string;
    const res = await productsPost(
      new Request("http://localhost/api/v1/products", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost", cookie },
        body: JSON.stringify({ unitId: unit, isWeighed: true, ...body }),
      }),
    );
    expect(res.status).toBe(201);
  }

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
  afterEach(() => {
    process.env = { ...saved };
  });

  test("токен даёт только список своего магазина и пишет в журнал; без токена и с чужим — 401", async () => {
    const a = await registerOwner("a@example.com");
    const b = await registerOwner("b@example.com");
    await addProduct(a.cookie, a.tenantId, { name: "Мука", plu: "3", salePrice: "9500.50" });
    await addProduct(a.cookie, a.tenantId, { name: "Рис без PLU", salePrice: "30000" });
    await addProduct(b.cookie, b.tenantId, { name: "Чужой сахар", plu: "12", salePrice: "14000" });
    Object.assign(process.env, { SCALE_SYNC_TOKEN_SHA256: HASH, SCALE_SYNC_TENANT_ID: a.tenantId, SCALE_SYNC_USER_ID: a.userId });

    expect((await get()).status).toBe(401);
    expect((await get(`Bearer ${"b".repeat(64)}`)).status).toBe(401);
    expect((await db.query("SELECT 1 FROM audit_log WHERE action = 'scale.sync'")).rowCount).toBe(0);

    const res = await get(`Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ items: [{ plu: "3", name: "Мука", price: "9500.50" }], withoutPlu: ["Рис без PLU"] });

    const log = await db.query("SELECT tenant_id, user_id, details FROM audit_log WHERE action = 'scale.sync'");
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ tenant_id: a.tenantId, user_id: a.userId, details: { items: 1 } });
    expect(JSON.stringify(log.rows[0])).not.toContain(TOKEN);
  });

  test("токен не открывает остальной API: с этим заголовком другие маршруты по-прежнему требуют вход", async () => {
    const a = await registerOwner("a@example.com");
    Object.assign(process.env, { SCALE_SYNC_TOKEN_SHA256: HASH, SCALE_SYNC_TENANT_ID: a.tenantId, SCALE_SYNC_USER_ID: a.userId });
    const res = await productsPost(
      new Request("http://localhost/api/v1/products", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", authorization: `Bearer ${TOKEN}` }, body: "{}" }),
    );
    expect(res.status).toBe(401);
  });

  test("сервер без настроек выгрузки отвечает 403", async () => {
    delete process.env.SCALE_SYNC_TOKEN_SHA256;
    expect((await get(`Bearer ${TOKEN}`)).status).toBe(403);
  });
});
