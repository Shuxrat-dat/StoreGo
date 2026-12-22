import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as stateGet } from "@/app/api/v1/notifications/route";
import { GET as outboxGet } from "@/app/api/v1/notifications/outbox/route";
import { POST as retryPost } from "@/app/api/v1/notifications/outbox/[id]/retry/route";
import { PATCH as recipientPatch } from "@/app/api/v1/notifications/recipients/[userId]/route";
import { DELETE as linkDelete, POST as linkPost } from "@/app/api/v1/notifications/telegram/link/route";
import { POST as testPost } from "@/app/api/v1/notifications/test/route";
import { POST as dispatchRoute } from "@/app/api/internal/notifications/dispatch/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { GET as refundsGet, POST as refundsPost } from "@/app/api/v1/sales/[id]/refunds/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { LOCALES } from "@/lib/i18n/config";
import { notifyMessages, type NotifyKey } from "@/lib/i18n/notify-messages";
import { withTenant } from "@/lib/tenant-context";
import { hashToken } from "@/modules/auth/service";
import { BACKOFF_MINUTES, dispatchDue, MAX_ATTEMPTS, nextDelayMs } from "@/modules/notifications/dispatch";
import { enqueueDailyReportForShift } from "@/modules/notifications/enqueue";
import { allowedEventsForRole, normalizeEvents, renderEvent, toggleEvent, type EventSnapshot } from "@/modules/notifications/events";
import { handleCommand, REPORT_COOLDOWN_SEC, resetBotState } from "@/modules/notifications/bot";
import { commandMenu, registerBotCommands, resolveCommand } from "@/modules/notifications/commands";
import { handleUpdate, pollUpdates } from "@/modules/notifications/link";
import { buildSnapshot, renderReportForRole, tashkentDate, type DailyReportSnapshot } from "@/modules/notifications/report";
import { runScheduledReports } from "@/modules/notifications/schedule";
import { createTelegramClient, getTelegramClient, sanitizeError, type SendOptions, type SendResult, type TelegramClient, type TelegramUpdate } from "@/modules/notifications/telegram";
import { resetScheduleThrottle, runCycle } from "@/modules/notifications/worker";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const TOKEN = "123456789:TEST_TOKEN_ABCDEFGHIJKLMNOPQRSTUV";
const NBSP = "\u00a0";

// Вместо настоящего Telegram: очередь ответов на отправку и список принятых сообщений.
class FakeTelegram implements TelegramClient {
  sent: { chatId: string; text: string; buttons?: SendOptions["buttons"] }[] = [];
  answered: string[] = [];
  queue: SendResult[] = [];
  updates: TelegramUpdate[] = [];
  polled: number[] = [];
  async sendMessage(chatId: string, text: string, options?: SendOptions): Promise<SendResult> {
    const r = this.queue.shift() ?? { ok: true };
    if (r.ok) this.sent.push({ chatId, text, buttons: options?.buttons });
    return r;
  }
  edited: { chatId: string; messageId: number; text: string; buttons?: SendOptions["buttons"] }[] = [];
  async editMessage(chatId: string, messageId: number, text: string, options?: SendOptions): Promise<SendResult> {
    const r = this.queue.shift() ?? { ok: true };
    if (r.ok) this.edited.push({ chatId, messageId, text, buttons: options?.buttons });
    return r;
  }
  async answerCallback(callbackId: string): Promise<void> {
    this.answered.push(callbackId);
  }
  menus: { languageCode?: string; commands: { command: string; description: string }[] }[] = [];
  async setCommands(commands: { command: string; description: string }[], languageCode?: string): Promise<boolean> {
    this.menus.push({ languageCode, commands });
    return true;
  }
  async getUpdates(offset: number): Promise<TelegramUpdate[]> {
    this.polled.push(offset);
    const u = this.updates;
    this.updates = [];
    return u;
  }
}

type Handler = (r: Request) => Promise<Response>;

function req(method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const call = (h: Handler, method: string, path: string, cookie?: string, body?: unknown) => h(req(method, path, cookie, body));

let counter = 0;

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Магазин Барака", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string, userId: user.id as string };
}

async function makeUser(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER", active = true) {
  counter += 1;
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, is_active, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), $5, now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${counter}@example.com`, `${role} ${counter}`, role, active],
  );
  const token = `token-${role}-${counter}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return { cookie: `session=${token}`, userId: rows[0].id as string };
}

// По умолчанию режим «после закрытия смены»: так работали тесты T22; режимы по расписанию проверяются отдельно.
// Утренняя сводка по умолчанию в тестах выключена (morning = false): старые проверки расписания и очереди её не ждут;
// её проверяют отдельные тесты, включая morning = true.
// Мгновенные уведомления (этап 4) в тестах тоже выключены по умолчанию (events = []): они не должны добавлять сообщения в очередь
// старым проверкам; их проверяют отдельные тесты.
async function link(tenantId: string, userId: string, chatId: number, enabled = true, mode: "DAILY" | "WEEKLY" | "SHIFT_CLOSE" = "SHIFT_CLOSE", morning = false, events: string[] = []) {
  await db.query(
    `INSERT INTO notification_recipients (tenant_id, user_id, chat_id, linked_at, enabled, schedule_mode, morning_enabled, event_types, updated_at) VALUES ($1, $2, $3, now(), $4, $5, $6, $7::text[], now())
     ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, enabled = EXCLUDED.enabled, schedule_mode = EXCLUDED.schedule_mode, morning_enabled = EXCLUDED.morning_enabled, event_types = EXCLUDED.event_types`,
    [tenantId, userId, chatId, enabled, mode, morning, events],
  );
}

async function createProduct(cookie: string, name: string, minStock = "0") {
  const { items } = await (await call(unitsGet, "GET", "/api/v1/units", cookie)).json();
  const res = await call(productsPost, "POST", "/api/v1/products", cookie, {
    name,
    unitId: items.find((u: { code: string }) => u.code === "pcs").id,
    salePrice: "15000",
    minStock,
  });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

async function receive(cookie: string, productId: string, qty: string) {
  expect((await call(purchasesPost, "POST", "/api/v1/purchases", cookie, { items: [{ productId, qty, unitCost: "100" }] })).status).toBe(201);
}

async function openShift(cookie: string) {
  const registerId = (await (await call(registersGet, "GET", "/api/v1/registers", cookie)).json())[0].id;
  const res = await call(openPost, "POST", "/api/v1/shifts/open", cookie, { registerId, openingCash: "0" });
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

const sell = async (cookie: string, shiftId: string, productId: string, qty: string, method: "CASH" | "CARD") => {
  const amount = qty === "2" ? "30000.00" : "15000.00";
  const res = await call(salesPost, "POST", "/api/v1/sales", cookie, {
    clientUuid: randomUUID(),
    shiftId,
    items: [{ productId, qty, unitPrice: "15000.00" }],
    payments: [{ method, amount }],
  });
  expect(res.status).toBe(201);
};

const closeShift = (cookie: string, id: string, countedCash: string) =>
  closePost(req("POST", `/api/v1/shifts/${id}/close`, cookie, { countedCash }), { params: Promise.resolve({ id }) });

// День магазина: приход, продажи (2 шт наличными + 1 шт картой = 45 000), товар «Молоко» с минимумом 30, закрытие смены.
async function runDay(owner: { cookie: string }, minStock = "30") {
  const milk = await createProduct(owner.cookie, "Молоко", minStock);
  await receive(owner.cookie, milk, "20");
  const shiftId = await openShift(owner.cookie);
  await sell(owner.cookie, shiftId, milk, "2", "CASH");
  await sell(owner.cookie, shiftId, milk, "1", "CARD");
  const res = await closeShift(owner.cookie, shiftId, "30000");
  expect(res.status).toBe(200);
  return { shiftId, milk };
}

const outbox = async () =>
  (
    await db.query(
      `SELECT o.id, o.status, o.attempts, o.last_error, o.next_attempt_at, u.role::text AS role, u.id AS user_id
       FROM notification_outbox o JOIN users u ON u.id = o.user_id ORDER BY u.role::text, u.full_name`,
    )
  ).rows;
const reports = async () => (await db.query("SELECT id, report_date::text AS d, snapshot FROM daily_reports")).rows;
const due = () => db.query("UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second' WHERE status = 'PENDING'");

let owner: { cookie: string; tenantId: string; userId: string };
let savedEnv: Record<string, string | undefined>;

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
  savedEnv = { t: process.env.TELEGRAM_BOT_TOKEN, u: process.env.TELEGRAM_BOT_USERNAME, k: process.env.NOTIFY_CRON_KEY };
});

beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  await db.query("UPDATE telegram_poll_state SET last_update_id = 0");
  process.env.TELEGRAM_BOT_TOKEN = TOKEN;
  process.env.TELEGRAM_BOT_USERNAME = "StoreGoTestBot";
  delete process.env.NOTIFY_CRON_KEY;
  owner = await registerOwner("owner@example.com");
});

afterAll(async () => {
  for (const [name, v] of [["TELEGRAM_BOT_TOKEN", savedEnv.t], ["TELEGRAM_BOT_USERNAME", savedEnv.u], ["NOTIFY_CRON_KEY", savedEnv.k]] as const) {
    if (v === undefined) delete process.env[name];
    else process.env[name] = v;
  }
  await db.end();
  await prisma.$disconnect();
});

describe("ежедневный отчёт: постановка в очередь", () => {
  it("первое закрытие смены: отчёт со снимком и сообщения только владельцу, администратору и кладовщику с разрешением", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    const keeperOk = await makeUser(owner.tenantId, "STOREKEEPER");
    const keeperNo = await makeUser(owner.tenantId, "STOREKEEPER");
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    const inactive = await makeUser(owner.tenantId, "ADMIN", false);
    await makeUser(owner.tenantId, "ADMIN"); // без Telegram
    await link(owner.tenantId, owner.userId, 1001);
    await link(owner.tenantId, admin.userId, 1002);
    await link(owner.tenantId, keeperOk.userId, 1003, true);
    await link(owner.tenantId, keeperNo.userId, 1004, false);
    await link(owner.tenantId, cashier.userId, 1005, true);
    await link(owner.tenantId, inactive.userId, 1006, true);

    await runDay(owner);

    const rows = await outbox();
    expect(rows.map((r) => r.role).sort()).toEqual(["ADMIN", "OWNER", "STOREKEEPER"]);
    expect(rows.every((r) => r.status === "PENDING")).toBe(true);
    const ids = new Set(rows.map((r) => r.user_id));
    expect(ids.has(admin.userId) && ids.has(keeperOk.userId) && ids.has(owner.userId)).toBe(true);
    expect(ids.has(cashier.userId) || ids.has(keeperNo.userId) || ids.has(inactive.userId)).toBe(false);

    const [report, ...rest] = await reports();
    expect(rest).toHaveLength(0);
    expect(report.d).toBe(tashkentDate(new Date()));
    expect(report.snapshot).toMatchObject({ version: 2, storeName: "Магазин Барака", salesCount: 2, revenue: "45000.00", cash: "30000.00", card: "15000.00" });
    expect(report.snapshot.lowStock).toEqual([{ productId: expect.any(String), name: "Молоко", unitCode: "pcs", qty: "17.000", minStock: "30.000" }]);
    // Себестоимости и закупочных цен в снимке нет; прибыль (выручка минус себестоимость проданного: 3 шт по 100) считается верно.
    expect(JSON.stringify(report.snapshot)).not.toMatch(/cost|avg/i);
    expect(report.snapshot.profit).toBe("44700.00");
  });

  it("каждая смена дня получает свой отчёт по своим цифрам; повторное закрытие отчёт не дублирует (D50)", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    const { shiftId, milk } = await runDay(owner);
    expect(await reports()).toHaveLength(1);
    expect(await outbox()).toHaveLength(1);
    expect((await closeShift(owner.cookie, shiftId, "30000")).status).toBe(409);
    expect(await reports()).toHaveLength(1);

    // Вторая смена: продажа 1 шт картой и возврат 1 шт молока из чека первой смены наличными.
    const second = await openShift(owner.cookie);
    await sell(owner.cookie, second, milk, "1", "CARD");
    const firstSale = (await db.query("SELECT id FROM sales WHERE shift_id = $1 ORDER BY created_at LIMIT 1", [shiftId])).rows[0].id as string;
    const items = await (await refundsGet(req("GET", `/api/v1/sales/${firstSale}/refunds`, owner.cookie), { params: Promise.resolve({ id: firstSale }) })).json();
    const refund = await refundsPost(
      req("POST", `/api/v1/sales/${firstSale}/refunds`, owner.cookie, {
        clientUuid: randomUUID(),
        shiftId: second,
        reason: "Brak",
        items: [{ saleItemId: items.items[0].saleItemId, qty: "1" }],
        payments: [{ method: "CASH", amount: "15000.00" }],
      }),
      { params: Promise.resolve({ id: firstSale }) },
    );
    expect(refund.status).toBe(201);
    expect((await closeShift(owner.cookie, second, "0")).status).toBe(200);

    const rows = (await db.query("SELECT shift_id, snapshot FROM daily_reports")).rows as { shift_id: string; snapshot: DailyReportSnapshot }[];
    expect(rows).toHaveLength(2);
    const byShift = Object.fromEntries(rows.map((r) => [r.shift_id, r.snapshot]));
    // Первая смена не изменилась; вторая — только свои продажи и возврат, оформленный в ней.
    expect(byShift[shiftId]).toMatchObject({ salesCount: 2, revenue: "45000.00", cash: "30000.00", card: "15000.00" });
    expect(byShift[shiftId].refundsCount).toBeUndefined();
    expect(byShift[second]).toMatchObject({ salesCount: 1, revenue: "0.00", cash: "-15000.00", card: "15000.00", refundsCount: 1, refundsTotal: "15000.00" });
    expect(byShift[second].shift).toMatchObject({ id: second, cashier: "Owner" });
    expect(await outbox()).toHaveLength(2);

    const text = renderReportForRole({ snapshot: byShift[second], role: "OWNER", locale: "ru" })!;
    expect(text.split("\n")[0]).toMatch(/^Смена \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}–\d{2}:\d{2} · Магазин Барака · кассир Owner$/);

    // Деньги в кассе на закрытии (D51): первая смена — 30 000 наличными, пересчитано 30 000.
    expect(byShift[shiftId].shift).toMatchObject({ expectedCash: "30000.00", countedCash: "30000.00" });
    const first = renderReportForRole({ snapshot: byShift[shiftId], role: "OWNER", locale: "ru" })!;
    expect(first).toContain(`В кассе: ожидалось 30${NBSP}000${NBSP}сум, пересчитано 30${NBSP}000${NBSP}сум, разница 0${NBSP}сум`);
  });

  it("строка «В кассе»: недостача со знаком −, излишек со знаком +; без блока «Оплаты» и у кладовщика её нет (D51)", () => {
    const base: DailyReportSnapshot = {
      version: 2,
      storeName: "Konimix",
      reportDate: "2026-10-24",
      generatedAt: "2026-10-24T09:27:17.594Z",
      salesCount: 3,
      revenue: "65000.00",
      cash: "65000.00",
      card: "0.00",
      lowStock: [],
      shift: { id: "s", openedAt: "2026-10-24T08:45:55.407Z", closedAt: "2026-10-24T09:27:17.567Z", cashier: "Shoxrux", expectedCash: "75000.00", countedCash: "12000.00" },
    };
    const short = renderReportForRole({ snapshot: base, role: "OWNER", locale: "ru" })!;
    expect(short).toContain(`В кассе: ожидалось 75${NBSP}000${NBSP}сум, пересчитано 12${NBSP}000${NBSP}сум, разница −63${NBSP}000${NBSP}сум`);
    const over = renderReportForRole({ snapshot: { ...base, shift: { ...base.shift!, countedCash: "75500.00" } }, role: "ADMIN", locale: "uz-Latn" })!;
    expect(over).toContain("Kassada:");
    expect(over).toContain(`farq +500${NBSP}`);
    expect(renderReportForRole({ snapshot: base, role: "OWNER", locale: "ru", types: ["sales"] })).not.toContain("В кассе");
    expect(renderReportForRole({ snapshot: base, role: "STOREKEEPER", locale: "ru" }) ?? "").not.toContain("В кассе");
    // Старый снимок смены без сумм кассы — строки нет.
    const old = renderReportForRole({ snapshot: { ...base, shift: { id: "s", openedAt: base.shift!.openedAt, closedAt: base.shift!.closedAt, cashier: "Shoxrux" } }, role: "OWNER", locale: "ru" })!;
    expect(old).not.toContain("В кассе");
  });

  it("параллельная постановка по одной смене даёт один отчёт и одно сообщение", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    const { shiftId } = await runDay(owner);
    await db.query("DELETE FROM daily_reports");
    const results = await Promise.all(Array.from({ length: 5 }, () => enqueueDailyReportForShift(owner.tenantId, shiftId)));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await reports()).toHaveLength(1);
    expect(await outbox()).toHaveLength(1);
  });

  it("дата отчёта — по открытию смены (Asia/Tashkent)", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    const { shiftId } = await runDay(owner);
    await db.query("DELETE FROM daily_reports");
    await db.query("UPDATE shifts SET opened_at = now() - interval '30 hours' WHERE id = $1", [shiftId]);
    await enqueueDailyReportForShift(owner.tenantId, shiftId);
    const { rows } = await db.query("SELECT (opened_at AT TIME ZONE 'Asia/Tashkent')::date::text AS d FROM shifts WHERE id = $1", [shiftId]);
    expect((await reports())[0].d).toBe(rows[0].d);
  });

  it("сбой очереди не мешает закрытию смены; рабочий процесс доделывает пропущенный отчёт", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await db.query(`CREATE OR REPLACE FUNCTION test_notify_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
    await db.query("CREATE TRIGGER test_notify_fail BEFORE INSERT ON daily_reports FOR EACH ROW EXECUTE FUNCTION test_notify_fail()");
    try {
      await runDay(owner); // runDay проверяет, что закрытие вернуло 200
      expect(await reports()).toHaveLength(0);
    } finally {
      await db.query("DROP TRIGGER test_notify_fail ON daily_reports");
      await db.query("DROP FUNCTION test_notify_fail()");
    }
    const fake = new FakeTelegram();
    const cycle = await runCycle(fake);
    expect(cycle.swept).toBe(1);
    expect(await reports()).toHaveLength(1);
    expect(cycle.sent).toBe(1);
  });

  it("без подключённых получателей отчёт создаётся, сообщений нет", async () => {
    await runDay(owner);
    expect(await reports()).toHaveLength(1);
    expect(await outbox()).toHaveLength(0);
  });
});

describe("отправка", () => {
  async function threeRecipients() {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 1001);
    await link(owner.tenantId, admin.userId, 1002);
    await link(owner.tenantId, keeper.userId, 1003);
    return { admin, keeper };
  }

  it("владелец и администратор получают деньги и «мало», кладовщик только «мало»; закупочных цен нет", async () => {
    await threeRecipients();
    await runDay(owner);
    const fake = new FakeTelegram();
    const summary = await dispatchDue(fake);
    expect(summary).toMatchObject({ claimed: 3, sent: 3 });

    const byChat = Object.fromEntries(fake.sent.map((m) => [m.chatId, m.text]));
    for (const chat of ["1001", "1002"]) {
      const text = byChat[chat];
      expect(text).toContain("Продаж: 2");
      expect(text).toContain(`Выручка: 45${NBSP}000${NBSP}сум`);
      expect(text).toContain(`Наличные: 30${NBSP}000${NBSP}сум`);
      expect(text).toContain(`Карта (по данным кассы): 15${NBSP}000${NBSP}сум`);
      expect(text).toContain("Мало товара (1):");
      expect(text).toContain("Молоко — 17 шт (минимум 30)");
    }
    expect(byChat["1003"]).toContain("Склад: мало товара");
    expect(byChat["1003"]).toContain("Молоко — 17 шт (минимум 30)");
    expect(byChat["1003"]).not.toMatch(/Выручка|Наличные|Карта|сум/);
    for (const m of fake.sent) expect(m.text).not.toMatch(/закуп|прибыл|себестоим|cost|profit/i);

    expect((await outbox()).every((r) => r.status === "SENT")).toBe(true);
    expect(await dispatchDue(fake)).toMatchObject({ claimed: 0, sent: 0 });
    expect(fake.sent).toHaveLength(3);
  });

  it("нет товара «мало»: владельцу отчёт «мало: нет», кладовщику ничего (отменено)", async () => {
    await threeRecipients();
    await runDay(owner, "0");
    const fake = new FakeTelegram();
    const summary = await dispatchDue(fake);
    expect(summary).toMatchObject({ sent: 2, cancelled: 1 });
    expect(fake.sent.find((m) => m.chatId === "1001")!.text).toContain("Мало товара: нет");
    expect(fake.sent.find((m) => m.chatId === "1003")).toBeUndefined();
    const keeperRow = (await outbox()).find((r) => r.role === "STOREKEEPER")!;
    expect(keeperRow.status).toBe("CANCELLED");
  });

  it("Telegram недоступен: ошибка записана, повтор с паузой, затем успех", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);
    const fake = new FakeTelegram();
    fake.queue.push({ ok: false, kind: "retry", error: "Telegram 502: Bad Gateway" });
    expect(await dispatchDue(fake)).toMatchObject({ claimed: 1, retried: 1, sent: 0 });
    let [row] = await outbox();
    expect(row.status).toBe("PENDING");
    expect(row.attempts).toBe(1);
    expect(row.last_error).toContain("502");
    expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + (BACKOFF_MINUTES[0] - 0.5) * 60_000);

    expect(await dispatchDue(fake)).toMatchObject({ claimed: 0 }); // срок повтора ещё не наступил
    await due();
    expect(await dispatchDue(fake)).toMatchObject({ claimed: 1, sent: 1 });
    [row] = await outbox();
    expect(row).toMatchObject({ status: "SENT", attempts: 2 });
  });

  it("после 8 неудач сообщение FAILED; повтор вручную возвращает в очередь и отправляет", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);
    const fake = new FakeTelegram();
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      fake.queue.push({ ok: false, kind: "retry", error: "Telegram 500: oops" });
      await due();
      await dispatchDue(fake);
    }
    let [row] = await outbox();
    expect(row).toMatchObject({ status: "FAILED", attempts: MAX_ATTEMPTS });

    const retry = await retryPost(req("POST", `/api/v1/notifications/outbox/${row.id}/retry`, owner.cookie), { params: Promise.resolve({ id: row.id }) });
    expect(retry.status).toBe(200);
    [row] = await outbox();
    expect(row).toMatchObject({ status: "PENDING", attempts: 0 });
    expect(await dispatchDue(fake)).toMatchObject({ sent: 1 });
    expect((await outbox())[0].status).toBe("SENT");
  });

  it("повтор вручную: не FAILED — 409, чужое или несуществующее — 404", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);
    const [row] = await outbox();
    const retry = (id: string, cookie: string) => retryPost(req("POST", `/api/v1/notifications/outbox/${id}/retry`, cookie), { params: Promise.resolve({ id }) });
    expect((await retry(row.id, owner.cookie)).status).toBe(409);
    expect((await retry(randomUUID(), owner.cookie)).status).toBe(404);
    const stranger = await registerOwner("stranger@example.com");
    expect((await retry(row.id, stranger.cookie)).status).toBe(404);
  });

  it("429: пауза не меньше retry_after; 403: FAILED и отвязка чата; постоянная ошибка: FAILED без повторов", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);
    const fake = new FakeTelegram();

    fake.queue.push({ ok: false, kind: "retry", retryAfterSec: 3600, error: "Telegram 429: Too Many Requests" });
    await dispatchDue(fake);
    let [row] = await outbox();
    expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 3500 * 1000);

    await due();
    fake.queue.push({ ok: false, kind: "blocked", error: "Telegram 403: bot was blocked by the user" });
    await dispatchDue(fake);
    [row] = await outbox();
    expect(row.status).toBe("FAILED");
    const rec = await db.query("SELECT chat_id FROM notification_recipients WHERE user_id = $1", [owner.userId]);
    expect(rec.rows[0].chat_id).toBeNull();
    expect(fake.sent).toHaveLength(0);

    await link(owner.tenantId, owner.userId, 1001);
    await db.query("UPDATE notification_outbox SET status = 'PENDING', attempts = 0, next_attempt_at = now()");
    fake.queue.push({ ok: false, kind: "permanent", error: "Telegram 400: bad request" });
    await dispatchDue(fake);
    [row] = await outbox();
    expect(row).toMatchObject({ status: "FAILED", attempts: 1 });
  });

  it("зависшее SENDING возвращается в очередь; с неистёкшей блокировкой не берётся", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);
    const fake = new FakeTelegram();
    await db.query("UPDATE notification_outbox SET status = 'SENDING', locked_until = now() + interval '5 minutes', attempts = 1");
    expect(await dispatchDue(fake)).toMatchObject({ claimed: 0 });
    await db.query("UPDATE notification_outbox SET locked_until = now() - interval '1 minute'");
    expect(await dispatchDue(fake)).toMatchObject({ claimed: 1, sent: 1 });
    expect((await outbox())[0]).toMatchObject({ status: "SENT", attempts: 2 });
  });

  it("два рабочих процесса одновременно: каждое сообщение уходит ровно один раз", async () => {
    await threeRecipients();
    await runDay(owner);
    const a = new FakeTelegram();
    const b = new FakeTelegram();
    const [ra, rb] = await Promise.all([dispatchDue(a), dispatchDue(b)]);
    expect(ra.sent + rb.sent).toBe(3);
    expect(a.sent.length + b.sent.length).toBe(3);
    expect(new Set([...a.sent, ...b.sent].map((m) => m.chatId)).size).toBe(3);
  });

  it("получатель изменился после постановки: отвязан или деактивирован — сообщение отменяется", async () => {
    const { admin } = await threeRecipients();
    await runDay(owner);
    await db.query("UPDATE notification_recipients SET chat_id = NULL WHERE user_id = $1", [owner.userId]);
    await db.query("UPDATE users SET is_active = false WHERE id = $1", [admin.userId]);
    const fake = new FakeTelegram();
    const summary = await dispatchDue(fake);
    expect(summary).toMatchObject({ cancelled: 2, sent: 1 });
    expect(fake.sent.map((m) => m.chatId)).toEqual(["1003"]);
  });

  it("язык сообщения берётся из профиля получателя", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    const res = await recipientPatch(req("PATCH", `/api/v1/notifications/recipients/${owner.userId}`, owner.cookie, { locale: "uz-Latn" }), { params: Promise.resolve({ userId: owner.userId }) });
    expect(res.status).toBe(200);
    await runDay(owner);
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    expect(fake.sent[0].text).toMatch(/^Smena .* kassir Owner/);
    expect(fake.sent[0].text).toContain("Tushum:");
  });
});

describe("клиент Telegram", () => {
  const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const withFetch = (impl: () => Promise<Response>) => createTelegramClient(TOKEN, impl as unknown as typeof fetch);

  it("классификация ответов", async () => {
    expect(await withFetch(async () => jsonResponse(200, { ok: true, result: {} })).sendMessage("1", "x")).toEqual({ ok: true });
    expect(await withFetch(async () => jsonResponse(429, { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 7 } })).sendMessage("1", "x")).toMatchObject({ ok: false, kind: "retry", retryAfterSec: 7 });
    expect(await withFetch(async () => jsonResponse(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked" })).sendMessage("1", "x")).toMatchObject({ kind: "blocked" });
    expect(await withFetch(async () => jsonResponse(400, { ok: false, error_code: 400, description: "Bad Request: chat not found" })).sendMessage("1", "x")).toMatchObject({ kind: "blocked" });
    expect(await withFetch(async () => jsonResponse(400, { ok: false, error_code: 400, description: "Bad Request: message is too long" })).sendMessage("1", "x")).toMatchObject({ kind: "permanent" });
    expect(await withFetch(async () => jsonResponse(502, { ok: false, error_code: 502, description: "Bad Gateway" })).sendMessage("1", "x")).toMatchObject({ kind: "retry" });
    expect(
      await withFetch(async () => {
        throw new Error("fetch failed");
      }).sendMessage("1", "x"),
    ).toMatchObject({ kind: "retry" });
  });

  it("токен не попадает в ошибки", async () => {
    const leakyNetwork = withFetch(async () => {
      throw new Error(`request to https://api.telegram.org/bot${TOKEN}/sendMessage failed`);
    });
    const leakyApi = withFetch(async () => jsonResponse(500, { ok: false, error_code: 500, description: `oops ${TOKEN}` }));
    for (const r of [await leakyNetwork.sendMessage("1", "x"), await leakyApi.sendMessage("1", "x")]) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).not.toContain(TOKEN);
        expect(r.error).not.toMatch(/bot\d+:/);
      }
    }
    expect(sanitizeError("GET /bot111222333:SECRET_part-1/x")).not.toContain("SECRET");
    expect(sanitizeError("x".repeat(500)).length).toBe(200);
  });

  it("getUpdates разбирает сообщения; ошибка API — исключение без токена", async () => {
    const ok = withFetch(async () =>
      jsonResponse(200, { ok: true, result: [{ update_id: 7, message: { chat: { id: 55, type: "private" }, text: "/start abc" } }, { update_id: 8, edited_message: {} }] }),
    );
    expect(await ok.getUpdates(1)).toEqual([
      { updateId: 7, chatId: "55", chatType: "private", text: "/start abc" },
      { updateId: 8, chatId: "", chatType: "", text: null },
    ]);
    const bad = withFetch(async () => jsonResponse(401, { ok: false, description: `Unauthorized ${TOKEN}` }));
    const error = await bad.getUpdates(1).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/Unauthorized/);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("без токена или имени бота клиента нет", () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(getTelegramClient()).toBeNull();
    process.env.TELEGRAM_BOT_TOKEN = "short";
    expect(getTelegramClient()).toBeNull();
  });

  it("паузы повторов: таблица и приоритет retry_after", () => {
    expect(BACKOFF_MINUTES).toEqual([1, 5, 15, 60, 180, 360, 720]);
    expect(nextDelayMs(1)).toBe(60_000);
    expect(nextDelayMs(3)).toBe(15 * 60_000);
    expect(nextDelayMs(20)).toBe(720 * 60_000);
    expect(nextDelayMs(1, 600)).toBe(600_000);
  });
});

describe("привязка Telegram", () => {
  const codeFrom = async (cookie: string) => {
    const res = await call(linkPost, "POST", "/api/v1/notifications/telegram/link", cookie);
    expect(res.status).toBe(201);
    const { url } = await res.json();
    expect(url).toMatch(/^https:\/\/t\.me\/StoreGoTestBot\?start=[A-Za-z0-9_-]{20,}$/);
    return (url as string).split("start=")[1];
  };
  const start = (code: string, chatId = "5001", chatType = "private", updateId = 1): TelegramUpdate => ({ updateId, chatId, chatType, text: `/start ${code}` });
  const state = async (cookie: string) => (await call(stateGet, "GET", "/api/v1/notifications", cookie)).json();

  it("ссылка с одноразовым кодом: в БД только хэш, новый код заменяет старый", async () => {
    const first = await codeFrom(owner.cookie);
    const second = await codeFrom(owner.cookie);
    const { rows } = await db.query("SELECT code_hash FROM telegram_link_codes");
    expect(rows).toHaveLength(1);
    expect(rows[0].code_hash).toBe(hashToken(second));
    expect(JSON.stringify(rows)).not.toContain(second);

    const fake = new FakeTelegram();
    await handleUpdate(fake, start(first));
    expect(fake.sent[0].text).toContain("Код недействителен");
    await handleUpdate(fake, start(second));
    expect(fake.sent[1].text).toContain("Telegram подключён к пользователю Owner");
    expect((await state(owner.cookie)).me.linked).toBe(true);
  });

  it("код одноразовый, истекает, чужие чаты и группы не подходят", async () => {
    const fake = new FakeTelegram();
    const used = await codeFrom(owner.cookie);
    await handleUpdate(fake, start(used, "5001", "group"));
    expect(fake.sent).toHaveLength(0);
    expect((await db.query("SELECT used_at FROM telegram_link_codes")).rows[0].used_at).toBeNull();

    await handleUpdate(fake, start(used));
    await handleUpdate(fake, start(used, "5002"));
    expect(fake.sent[1].text).toContain("Код недействителен");
    expect((await db.query("SELECT chat_id::text FROM notification_recipients")).rows).toEqual([{ chat_id: "5001" }]);

    const expired = await codeFrom(owner.cookie);
    await db.query("UPDATE telegram_link_codes SET expires_at = now() - interval '1 minute'");
    await handleUpdate(fake, start(expired, "5003"));
    expect(fake.sent[2].text).toContain("Код недействителен");
    await handleUpdate(fake, start("A".repeat(24), "5004"));
    expect(fake.sent[3].text).toContain("Код недействителен");
  });

  it("чат уже подключён к другому пользователю магазина — отказ, код не расходуется", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    await link(owner.tenantId, owner.userId, 777);
    const code = await codeFrom(admin.cookie);
    const fake = new FakeTelegram();
    await handleUpdate(fake, start(code, "777"));
    expect(fake.sent[0].text).toContain("уже подключён");
    expect((await db.query("SELECT used_at FROM telegram_link_codes")).rows[0].used_at).toBeNull();
    expect((await db.query("SELECT 1 FROM notification_recipients WHERE user_id = $1", [admin.userId])).rows).toHaveLength(0);
  });

  it("магазины изолированы: тот же чат у другого tenant подключается независимо", async () => {
    const other = await registerOwner("other@example.com");
    const fake = new FakeTelegram();
    await handleUpdate(fake, start(await codeFrom(owner.cookie), "9001"));
    await handleUpdate(fake, start(await codeFrom(other.cookie), "9001", "private", 2));
    expect((await state(owner.cookie)).me.linked).toBe(true);
    expect((await state(other.cookie)).me.linked).toBe(true);
    const { rows } = await db.query("SELECT tenant_id FROM notification_recipients WHERE chat_id = 9001");
    expect(new Set(rows.map((r) => r.tenant_id))).toEqual(new Set([owner.tenantId, other.tenantId]));
  });

  it("кассиру и кладовщику без разрешения код не выдаётся; отозванное разрешение отменяет код", async () => {
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    expect((await call(linkPost, "POST", "/x", cashier.cookie)).status).toBe(403);
    expect((await call(linkPost, "POST", "/x", keeper.cookie)).status).toBe(403);

    const grant = (enabled: boolean) =>
      recipientPatch(req("PATCH", `/api/v1/notifications/recipients/${keeper.userId}`, owner.cookie, { enabled }), { params: Promise.resolve({ userId: keeper.userId }) });
    expect((await grant(true)).status).toBe(200);
    const code = await codeFrom(keeper.cookie);
    expect((await grant(false)).status).toBe(200);
    const fake = new FakeTelegram();
    await handleUpdate(fake, start(code, "6001"));
    expect(fake.sent[0].text).toContain("Код недействителен");
    expect((await db.query("SELECT chat_id FROM notification_recipients WHERE user_id = $1", [keeper.userId])).rows[0].chat_id).toBeNull();
  });

  it("опрос Telegram: сообщение обрабатывается, смещение сохраняется в БД", async () => {
    const fake = new FakeTelegram();
    fake.updates = [start(await codeFrom(owner.cookie), "5001", "private", 5), { updateId: 6, chatId: "5001", chatType: "private", text: "привет" }];
    expect(await pollUpdates(fake)).toBe(2);
    // Ответ на привязку и подсказка «не понял» на посторонний текст.
    expect(fake.sent).toHaveLength(2);
    expect((await db.query("SELECT last_update_id::text AS v FROM telegram_poll_state")).rows[0].v).toBe("6");
    await pollUpdates(fake);
    expect(fake.polled).toEqual([1, 7]);
  });

  it("/start без кода в личном чате даёт приветствие; прочий текст — подсказку /help; группы игнорируются", async () => {
    const fake = new FakeTelegram();
    await handleUpdate(fake, { updateId: 1, chatId: "1", chatType: "private", text: "/start" });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].text).toContain("StoreGo Reports");
    await handleUpdate(fake, { updateId: 2, chatId: "1", chatType: "private", text: "hello" });
    expect(fake.sent).toHaveLength(2);
    expect(fake.sent[1].text).toContain("/help");
    await handleUpdate(fake, { updateId: 3, chatId: "1", chatType: "group", text: "/start" });
    expect(fake.sent).toHaveLength(2);
  });

  it("Telegram не настроен: ссылка и тест — 500, состояние это показывает", async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect((await call(linkPost, "POST", "/x", owner.cookie)).status).toBe(500);
    expect((await call(testPost, "POST", "/x", owner.cookie)).status).toBe(500);
    expect((await state(owner.cookie)).telegram).toEqual({ configured: false, botUsername: null });
  });

  it("тестовое сообщение без привязки — 409; отвязка снимает чат", async () => {
    expect((await call(testPost, "POST", "/x", owner.cookie)).status).toBe(409);
    await link(owner.tenantId, owner.userId, 1001);
    expect((await call(linkDelete, "DELETE", "/x", owner.cookie)).status).toBe(200);
    expect((await db.query("SELECT chat_id FROM notification_recipients WHERE user_id = $1", [owner.userId])).rows[0].chat_id).toBeNull();
    expect((await call(testPost, "POST", "/x", owner.cookie)).status).toBe(409);
  });
});

describe("API и права", () => {
  it("кассир и кладовщик без разрешения: всё запрещено", async () => {
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    for (const who of [cashier, keeper]) {
      expect((await call(stateGet, "GET", "/x", who.cookie)).status).toBe(403);
      expect((await call(outboxGet, "GET", "/x", who.cookie)).status).toBe(403);
      expect((await call(linkDelete, "DELETE", "/x", who.cookie)).status).toBe(403);
      const patch = await recipientPatch(req("PATCH", `/x/${who.userId}`, who.cookie, { locale: "ru" }), { params: Promise.resolve({ userId: who.userId }) });
      expect(patch.status).toBe(403);
    }
    expect((await call(stateGet, "GET", "/x")).status).toBe(401);
  });

  it("кладовщик с разрешением видит своё состояние, но не получателей и историю", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, keeper.userId, 3001, true);
    const res = await call(stateGet, "GET", "/x", keeper.cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.recipients).toBeNull();
    expect(body.me.linked).toBe(true);
    expect((await call(outboxGet, "GET", "/x", keeper.cookie)).status).toBe(403);
  });

  it("выдаёт и отзывает разрешение только владелец; администратор, самому себе и владельцу — нельзя", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    const patch = (cookie: string, userId: string, body: unknown) =>
      recipientPatch(req("PATCH", `/x/${userId}`, cookie, body), { params: Promise.resolve({ userId }) });

    expect((await patch(admin.cookie, keeper.userId, { enabled: true })).status).toBe(403);
    expect((await patch(owner.cookie, owner.userId, { enabled: false })).status).toBe(403);
    expect((await patch(owner.cookie, keeper.userId, {})).status).toBe(422);
    expect((await patch(owner.cookie, keeper.userId, { locale: "en" })).status).toBe(422);
    expect((await patch(owner.cookie, keeper.userId, { locale: "uz-Latn" })).status).toBe(403); // язык меняет только сам получатель
    expect((await patch(owner.cookie, randomUUID(), { enabled: true })).status).toBe(404);

    expect((await patch(owner.cookie, keeper.userId, { enabled: true })).status).toBe(200);
    await link(owner.tenantId, keeper.userId, 3002, true);
    expect((await patch(owner.cookie, keeper.userId, { enabled: false })).status).toBe(200);
    expect((await db.query("SELECT enabled, chat_id FROM notification_recipients WHERE user_id = $1", [keeper.userId])).rows[0]).toEqual({ enabled: false, chat_id: null });
  });

  it("получатели и история: без chat_id и без текста отчётов; администратор видит", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);

    const state = await (await call(stateGet, "GET", "/x", admin.cookie)).json();
    expect(state.recipients.map((r: { role: string }) => r.role)).toEqual(["OWNER", "ADMIN"]);
    expect(JSON.stringify(state)).not.toMatch(/chat/i);

    const list = await (await call(outboxGet, "GET", "/x", admin.cookie)).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ status: "PENDING", recipient: "Owner", role: "OWNER" });
    expect(JSON.stringify(list)).not.toMatch(/snapshot|revenue|Выручка/);
  });

  it("изоляция: чужой магазин не видит очередь, RLS без контекста пуст, у pos_app нет прав на состояние опроса", async () => {
    await link(owner.tenantId, owner.userId, 1001);
    await runDay(owner);
    const stranger = await registerOwner("stranger@example.com");
    expect((await (await call(outboxGet, "GET", "/x", stranger.cookie)).json()).items).toEqual([]);
    expect(await withTenant(stranger.tenantId, (tx) => tx.notificationOutbox.findMany())).toEqual([]);
    expect(await prisma.notificationOutbox.findMany()).toEqual([]);
    expect(await prisma.dailyReport.findMany()).toEqual([]);
    await expect(prisma.$queryRaw`SELECT * FROM telegram_poll_state`).rejects.toThrow(/permission denied/i);
  });

  it("внутренний запуск цикла: без ключа и с неверным ключом отклоняется", async () => {
    const run = (key?: string) => dispatchRoute(req("POST", "/api/internal/notifications/dispatch", undefined, undefined, key ? { "x-notify-key": key } : {}));
    expect((await run("whatever-key-0123456789")).status).toBe(500); // ключ на сервере не задан
    process.env.NOTIFY_CRON_KEY = "cron-key-0123456789abcdef";
    expect((await run()).status).toBe(401);
    expect((await run("wrong-key-0123456789abcdef")).status).toBe(401);
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect((await run("cron-key-0123456789abcdef")).status).toBe(500); // ключ верный, Telegram не настроен
  });
});

describe("текст по ролям и словарь", () => {
  const snapshot: DailyReportSnapshot = {
    version: 1,
    storeName: "Барака",
    reportDate: "2026-10-21",
    generatedAt: "2026-10-21T16:05:00.000Z",
    salesCount: 3,
    revenue: "1250000.00",
    cash: "900000.00",
    card: "350000.00",
    lowStock: [{ productId: "p1", name: "Мука 1 кг", unitCode: "pcs", qty: "2.000", minStock: "5.000" }],
  };

  it("владелец и администратор — с деньгами, время по Ташкенту; кладовщик и кассир — только «мало»", () => {
    const text = renderReportForRole({ snapshot, role: "OWNER", locale: "ru" })!;
    expect(text.split("\n")[0]).toBe("Отчёт за 21.10.2026 · Барака (данные на 21:05)");
    expect(text).toContain(`Выручка: 1${NBSP}250${NBSP}000${NBSP}сум`);
    expect(renderReportForRole({ snapshot, role: "ADMIN", locale: "ru" })).toBe(text);
    for (const role of ["STOREKEEPER", "CASHIER"] as const) {
      const low = renderReportForRole({ snapshot, role, locale: "ru" })!;
      expect(low).toBe("Склад: мало товара (Барака, 21.10.2026)\nМука 1 кг — 2 шт (минимум 5)");
    }
    expect(renderReportForRole({ snapshot: { ...snapshot, lowStock: [] }, role: "STOREKEEPER", locale: "ru" })).toBeNull();
    expect(renderReportForRole({ snapshot: { ...snapshot, lowStock: [] }, role: "OWNER", locale: "ru" })).toContain("Мало товара: нет");
  });

  it("узбекский текст и хвост «ещё N» при большом списке", () => {
    const many = Array.from({ length: 35 }, (_, i) => ({ productId: String(i), name: `T${i}`, unitCode: "pcs", qty: "1.000", minStock: "9.000" }));
    const lines = renderReportForRole({ snapshot: { ...snapshot, lowStock: many }, role: "OWNER", locale: "uz-Latn" })!.split("\n");
    expect(lines.join("\n")).toContain("Tushum:");
    expect(lines.join("\n")).toContain("Tovar kam (35):");
    expect(lines[lines.length - 1]).toBe("… yana 5 ta");
  });

  it("словарь: одинаковые ключи, плейсхолдеры и нет пустых строк", () => {
    const keys = Object.keys(notifyMessages.ru) as NotifyKey[];
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(notifyMessages[locale]).sort()).toEqual([...keys].sort());
      for (const key of keys) {
        expect(notifyMessages[locale][key].trim()).not.toBe("");
        expect(placeholders(notifyMessages[locale][key])).toEqual(placeholders(notifyMessages.ru[key]));
      }
    }
  });
});

describe("бот: команды и кнопки (этап 1)", () => {
  const msg = (text: string, chatId: string, chatType = "private", updateId = 1): TelegramUpdate => ({ updateId, chatId, chatType, text });
  const press = (data: string, chatId: string, chatType = "private", id = "cb-1"): TelegramUpdate => ({
    updateId: 1,
    chatId,
    chatType,
    text: null,
    callback: { id, data },
  });
  const linkedChat = async (chatId: number) => (await db.query("SELECT user_id FROM notification_recipients WHERE chat_id = $1", [chatId])).rows.map((r) => r.user_id as string);
  const callbacks = (fake: FakeTelegram) => fake.sent.flatMap((m) => (m.buttons ?? []).flat().map((b) => b.data));
  const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const renameStore = (tenantId: string, name: string) => db.query("UPDATE stores SET name = $2 WHERE tenant_id = $1", [tenantId, name]);

  beforeEach(() => {
    resetBotState();
  });

  it("/start без кода: приветствие и кнопки, пароль не запрашивается, данные магазинов не раскрываются", async () => {
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/start", "4001"));
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].text).toContain("StoreGo Reports");
    expect(fake.sent[0].text).toContain("Пароль от StoreGo в Telegram вводить не нужно");
    expect(callbacks(fake).sort()).toEqual(["cmd:connect", "cmd:help", "cmd:report", "cmd:settings", "cmd:shop"]);
    expect(fake.sent[0].text).not.toContain("Барака");
  });

  it("/help, неизвестный текст; в группах бот молчит", async () => {
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/help", "4001"));
    expect(fake.sent[0].text).toContain("/report");
    expect(fake.sent[0].text).toContain("/shop");
    await handleUpdate(fake, msg("абракадабра", "4001"));
    expect(fake.sent[1].text).toContain("/help");
    await handleUpdate(fake, msg("/shop", "-100500", "group"));
    await handleUpdate(fake, msg("/report", "-100500", "supergroup"));
    await handleUpdate(fake, press("cmd:shop", "-100500", "group"));
    expect(fake.sent).toHaveLength(2);
  });

  it("/shop: без привязки подсказка; с привязкой — только магазины этого чата; несколько магазинов раздельно", async () => {
    const other = await registerOwner("other@example.com");
    await renameStore(other.tenantId, "Другой магазин");
    const third = await registerOwner("third@example.com");
    await renameStore(third.tenantId, "Чужой магазин");
    await link(owner.tenantId, owner.userId, 4100);
    await link(other.tenantId, other.userId, 4100);
    await link(third.tenantId, third.userId, 4200);

    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/shop", "4999"));
    expect(fake.sent[0].text).toContain("не подключён ни один магазин");

    await handleUpdate(fake, msg("/shop", "4100"));
    const text = fake.sent[1].text;
    expect(text).toContain("Магазин Барака");
    expect(text).toContain("Другой магазин");
    expect(text).not.toContain("Чужой магазин");
    expect(text).toContain("Владелец");
    expect(fake.sent[1].buttons).toHaveLength(2);
  });

  it("/report: каждый чат получает только отчёт своего магазина", async () => {
    await runDay(owner);
    const other = await registerOwner("other@example.com");
    await renameStore(other.tenantId, "Другой магазин");
    await link(owner.tenantId, owner.userId, 4301);
    await link(other.tenantId, other.userId, 4302);

    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/report", "4301"));
    await handleUpdate(fake, msg("/report", "4302"));
    const mine = fake.sent.filter((m) => m.chatId === "4301");
    const theirs = fake.sent.filter((m) => m.chatId === "4302");
    expect(mine).toHaveLength(1);
    expect(mine[0].text).toContain("Магазин Барака");
    expect(mine[0].text).toContain(`45${NBSP}000`);
    expect(mine[0].text).toContain("Молоко");
    expect(theirs).toHaveLength(1);
    expect(theirs[0].text).toContain("Другой магазин");
    expect(theirs[0].text).toContain("Продаж: 0");
    expect(theirs[0].text).not.toContain(`45${NBSP}000`);
    expect(theirs[0].text).not.toContain("Молоко");
    expect(theirs[0].text).not.toContain("Барака");
  });

  it("/report: чат с двумя магазинами получает два отчёта, каждый со своими данными", async () => {
    await runDay(owner);
    const other = await registerOwner("other@example.com");
    await renameStore(other.tenantId, "Другой магазин");
    await link(owner.tenantId, owner.userId, 4400);
    await link(other.tenantId, other.userId, 4400);

    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/report", "4400"));
    expect(fake.sent).toHaveLength(2);
    const a = fake.sent.find((m) => m.text.includes("Барака"))!;
    const b = fake.sent.find((m) => m.text.includes("Другой магазин"))!;
    expect(a.text).toContain(`45${NBSP}000`);
    expect(b.text).not.toContain(`45${NBSP}000`);
    expect(a.text).not.toContain("Другой магазин");
  });

  it("/report: кассир, отключённый сотрудник и кладовщик без разрешения отчёт не получают", async () => {
    await runDay(owner);
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    const inactive = await makeUser(owner.tenantId, "ADMIN", false);
    const keeperNo = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, cashier.userId, 4501);
    await link(owner.tenantId, inactive.userId, 4502);
    await link(owner.tenantId, keeperNo.userId, 4503, false);

    const fake = new FakeTelegram();
    for (const chat of ["4501", "4502", "4503"]) await handleUpdate(fake, msg("/report", chat));
    expect(fake.sent).toHaveLength(3);
    for (const m of fake.sent) {
      expect(m.text).toContain("Нет магазинов, отчёты по которым вам доступны");
      expect(m.text).not.toContain("Молоко");
    }
    await handleUpdate(fake, msg("/shop", "4502"));
    expect(fake.sent[3].text).toContain("доступ приостановлен");
  });

  it("/report: кладовщик с разрешением видит только «мало товара», без денег", async () => {
    await runDay(owner);
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, keeper.userId, 4601, true);
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/report", "4601"));
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].text).toContain("Молоко");
    expect(fake.sent[0].text).not.toContain("Выручка");
    expect(fake.sent[0].text).not.toContain(`45${NBSP}000`);
  });

  it("/report: частые запросы ограничены, после паузы снова работает", async () => {
    await link(owner.tenantId, owner.userId, 4701);
    const fake = new FakeTelegram();
    const t0 = Date.now();
    await handleCommand(fake, msg("/report", "4701"), t0);
    await handleCommand(fake, msg("/report", "4701"), t0 + 5_000);
    expect(fake.sent[1].text).toContain(`${REPORT_COOLDOWN_SEC} секунд`);
    await handleCommand(fake, msg("/report", "4701"), t0 + (REPORT_COOLDOWN_SEC + 1) * 1000);
    expect(fake.sent).toHaveLength(3);
    expect(fake.sent[2].text).toContain("Отчёт за");
  });

  it("кнопки: отчёт и магазин работают, нажатие подтверждается, мусорные данные игнорируются", async () => {
    await link(owner.tenantId, owner.userId, 4801);
    const fake = new FakeTelegram();
    await handleUpdate(fake, press("cmd:shop", "4801", "private", "c1"));
    await handleUpdate(fake, press("cmd:report", "4801", "private", "c2"));
    await handleUpdate(fake, press("cmd:connect", "4801", "private", "c3"));
    expect(fake.answered).toEqual(["c1", "c2", "c3"]);
    expect(fake.sent).toHaveLength(3);
    expect(fake.sent[2].text).toContain("Ссылка одноразовая");
    await handleUpdate(fake, press("cmd:zzz", "4801"));
    await handleUpdate(fake, press("unlink:yes:not-a-uuid", "4801"));
    await handleUpdate(fake, press(`unlink:drop:${owner.userId}`, "4801"));
    await handleUpdate(fake, press("", "4801"));
    expect(fake.sent).toHaveLength(3);
    expect(await linkedChat(4801)).toEqual([owner.userId]);
  });

  it("отвязка: подтверждение, затем чат больше не получает отчёты; повторное нажатие безвредно", async () => {
    await link(owner.tenantId, owner.userId, 4901);
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/disconnect", "4901"));
    expect(fake.sent[0].text).toContain("Отключить магазин «Магазин Барака»");
    expect(callbacks(fake)).toContain(`unlink:yes:${owner.userId}`);
    expect(await linkedChat(4901)).toHaveLength(1);

    await handleUpdate(fake, press("unlink:no", "4901"));
    expect(await linkedChat(4901)).toHaveLength(1);

    await handleUpdate(fake, press(`unlink:yes:${owner.userId}`, "4901"));
    expect(fake.sent[1].text).toContain("отключён от этого чата");
    expect(await linkedChat(4901)).toHaveLength(0);
    await handleUpdate(fake, press(`unlink:yes:${owner.userId}`, "4901"));
    expect(fake.sent[2].text).toContain("уже не найдена");

    const row = (await db.query("SELECT chat_id, linked_at FROM notification_recipients WHERE user_id = $1", [owner.userId])).rows[0];
    expect(row.chat_id).toBeNull();
    expect(row.linked_at).toBeNull();
    await handleUpdate(fake, msg("/report", "4901"));
    expect(fake.sent[3].text).toContain("Нет магазинов, отчёты по которым вам доступны");
  });

  it("отвязка чужой привязки невозможна: поддельные данные кнопки из другого чата ничего не меняют", async () => {
    const other = await registerOwner("other@example.com");
    await link(owner.tenantId, owner.userId, 5001);
    await link(other.tenantId, other.userId, 5002);
    const fake = new FakeTelegram();
    // Чат 5002 подставляет id владельца первого магазина.
    await handleUpdate(fake, press(`unlink:yes:${owner.userId}`, "5002"));
    await handleUpdate(fake, press(`unlink:ask:${owner.userId}`, "5002"));
    await handleUpdate(fake, press(`unlink:yes:${owner.userId}`, "7777"));
    expect(fake.sent).toHaveLength(3);
    expect(fake.sent.every((m) => m.text.includes("уже не найдена"))).toBe(true);
    expect(await linkedChat(5001)).toEqual([owner.userId]);
    expect(await linkedChat(5002)).toEqual([other.userId]);
  });

  it("отвязка одного из двух магазинов не затрагивает второй", async () => {
    const other = await registerOwner("other@example.com");
    await renameStore(other.tenantId, "Другой магазин");
    await link(owner.tenantId, owner.userId, 5100);
    await link(other.tenantId, other.userId, 5100);
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/disconnect", "5100"));
    expect(fake.sent[0].text).toContain("Какой магазин отключить");
    expect(callbacks(fake)).toEqual(expect.arrayContaining([`unlink:ask:${owner.userId}`, `unlink:ask:${other.userId}`]));
    await handleUpdate(fake, press(`unlink:yes:${other.userId}`, "5100"));
    expect(await linkedChat(5100)).toEqual([owner.userId]);
  });

  it("привязка по коду по-прежнему работает рядом с командами", async () => {
    const res = await call(linkPost, "POST", "/api/v1/notifications/telegram/link", owner.cookie);
    const code = ((await res.json()).url as string).split("start=")[1];
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg(`/start ${code}`, "5200"));
    expect(fake.sent[0].text).toContain("Telegram подключён к пользователю Owner");
    await handleUpdate(fake, msg("/shop", "5200"));
    expect(fake.sent[1].text).toContain("Магазин Барака");
  });

  it("клиент Telegram: кнопки уходят как inline_keyboard, callback_query разбирается, сбой отправки не ломает бота", async () => {
    const bodies: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (url: string, init: { body: string }) => {
      bodies.push({ url, body: JSON.parse(init.body) });
      if (url.endsWith("/getUpdates")) {
        return jsonResponse(200, {
          ok: true,
          result: [
            { update_id: 11, callback_query: { id: "cq1", data: "cmd:shop", message: { chat: { id: 66, type: "private" } } } },
            { update_id: 12, callback_query: { id: "cq2", message: { chat: { id: 67, type: "private" } } } },
          ],
        });
      }
      return jsonResponse(200, { ok: true, result: {} });
    }) as unknown as typeof fetch;
    const client = createTelegramClient(TOKEN, fetchImpl);

    await client.sendMessage("1", "hi", { buttons: [[{ text: "Да", data: "unlink:yes:x" }, { text: "Нет", data: "unlink:no" }]] });
    expect(bodies[0].body.reply_markup).toEqual({ inline_keyboard: [[{ text: "Да", callback_data: "unlink:yes:x" }, { text: "Нет", callback_data: "unlink:no" }]] });
    await client.sendMessage("1", "plain");
    expect(bodies[1].body).not.toHaveProperty("reply_markup");

    await client.answerCallback("cq1");
    expect(bodies[2].url).toMatch(/answerCallbackQuery$/);
    expect(bodies[2].body).toEqual({ callback_query_id: "cq1" });

    const updates = await client.getUpdates(1);
    expect(bodies[3].body.allowed_updates).toEqual(["message", "callback_query"]);
    expect(updates[0]).toEqual({ updateId: 11, chatId: "66", chatType: "private", text: null, callback: { id: "cq1", data: "cmd:shop" } });
    // Кнопка без данных не превращается в команду.
    expect(updates[1]).toEqual({ updateId: 12, chatId: "67", chatType: "private", text: null });

    const failing = createTelegramClient(TOKEN, (async () => {
      throw new Error(`request to https://api.telegram.org/bot${TOKEN}/answerCallbackQuery failed`);
    }) as unknown as typeof fetch);
    await expect(failing.answerCallback("x")).resolves.toBeUndefined();
  });

  it("клиент Telegram: editMessage правит сообщение; «не изменено» — не ошибка; сбои классифицируются", async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = [];
    const reply = (status: number, body: unknown) => (async (url: string, init: { body: string }) => {
      seen.push({ url, body: JSON.parse(init.body) });
      return jsonResponse(status, body);
    }) as unknown as typeof fetch;

    const ok = createTelegramClient(TOKEN, reply(200, { ok: true, result: {} }));
    expect(await ok.editMessage("5", 9, "новый текст", { buttons: [[{ text: "A", data: "x" }]] })).toEqual({ ok: true });
    expect(seen[0].url).toMatch(/editMessageText$/);
    expect(seen[0].body).toMatchObject({ chat_id: "5", message_id: 9, text: "новый текст", reply_markup: { inline_keyboard: [[{ text: "A", callback_data: "x" }]] } });

    const same = createTelegramClient(TOKEN, reply(400, { ok: false, error_code: 400, description: "Bad Request: message is not modified" }));
    expect(await same.editMessage("5", 9, "тот же")).toEqual({ ok: true });
    const gone = createTelegramClient(TOKEN, reply(400, { ok: false, error_code: 400, description: "Bad Request: message to edit not found" }));
    expect(await gone.editMessage("5", 9, "x")).toMatchObject({ ok: false, kind: "permanent" });
    const blocked = createTelegramClient(TOKEN, reply(403, { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }));
    expect(await blocked.editMessage("5", 9, "x")).toMatchObject({ ok: false, kind: "blocked" });
    const leaky = createTelegramClient(TOKEN, (async () => {
      throw new Error(`request to https://api.telegram.org/bot${TOKEN}/editMessageText failed`);
    }) as unknown as typeof fetch);
    const failed = await leaky.editMessage("5", 9, "x");
    expect(failed).toMatchObject({ ok: false, kind: "retry" });
    expect(JSON.stringify(failed)).not.toContain(TOKEN);

    const updates = await createTelegramClient(TOKEN, (async () =>
      jsonResponse(200, { ok: true, result: [{ update_id: 3, callback_query: { id: "c", data: "set:s:x", message: { message_id: 41, chat: { id: 8, type: "private" } } } }] })) as unknown as typeof fetch).getUpdates(1);
    expect(updates[0].callback).toEqual({ id: "c", data: "set:s:x", messageId: 41 });
  });
});

describe("бот: команды на узбекском, период, смена, язык", () => {
  const msg = (text: string, chatId: string, updateId = 1): TelegramUpdate => ({ updateId, chatId, chatType: "private", text });
  const press = (data: string, chatId: string): TelegramUpdate => ({ updateId: 1, chatId, chatType: "private", text: null, callback: { id: "cb", data } });
  const localeOfChat = async (chatId: number) => (await db.query("SELECT locale FROM notification_recipients WHERE chat_id = $1", [chatId])).rows.map((r) => r.locale as string);

  beforeEach(() => {
    resetBotState();
  });

  it("узбекские названия работают как прежние английские; регистр не важен; неизвестная команда — подсказка", async () => {
    expect(resolveCommand("bugun")).toBe("today");
    expect(resolveCommand("REPORT")).toBe("today");
    expect(resolveCommand("yordam")).toBe("help");
    expect(resolveCommand("dokon")).toBe("shop");
    expect(resolveCommand("sozlamalar")).toBe("settings");
    expect(resolveCommand("uzish")).toBe("disconnect");
    expect(resolveCommand("nope")).toBeUndefined();
    expect(resolveCommand(undefined)).toBeUndefined();

    await runDay(owner);
    await link(owner.tenantId, owner.userId, 5001);
    const fake = new FakeTelegram();
    const t0 = Date.now();
    await handleCommand(fake, msg("/bugun", "5001"), t0);
    await handleCommand(fake, msg("/report", "5001"), t0 + 20_000);
    // Пауза между запросами сдвигает время в заголовке («данные на ЧЧ:ММ»), остальное совпадает.
    const noTime = (text: string) => text.replace(/\(данные на [^)]*\)/, "");
    expect(noTime(fake.sent[0].text)).toBe(noTime(fake.sent[1].text));
    await handleCommand(fake, msg("/yordam", "5001"));
    expect(fake.sent[2].text).toContain("/hafta");
    await handleCommand(fake, msg("/dokon", "5001"));
    expect(fake.sent[3].text).toContain("Магазин Барака");
    await handleCommand(fake, msg("/abrakadabra", "5001"));
    expect(fake.sent[4].text).toContain("/help");
  });

  it("/kecha — вчера (сегодняшние продажи не входят), /hafta — 7 дней и сегодня", async () => {
    await runDay(owner);
    await link(owner.tenantId, owner.userId, 5101);
    const fake = new FakeTelegram();
    const t0 = Date.now();
    await handleCommand(fake, msg("/kecha", "5101"), t0);
    expect(fake.sent[0].text).toContain("Продаж: 0");
    expect(fake.sent[0].text).not.toContain(`45${NBSP}000`);
    await handleCommand(fake, msg("/hafta", "5101"), t0 + 20_000);
    expect(fake.sent[1].text).toContain(`45${NBSP}000`);
    expect(fake.sent[1].text).toMatch(/Отчёт за \d\d\.\d\d\.\d{4}–\d\d\.\d\d\.\d{4}/);
  });

  it("/top — только лучшие товары, без выручки; кладовщику денег не показывает", async () => {
    await runDay(owner);
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 5201);
    await link(owner.tenantId, keeper.userId, 5202, true);
    const fake = new FakeTelegram();
    await handleCommand(fake, msg("/top", "5201"));
    expect(fake.sent[0].text).toContain("Молоко");
    expect(fake.sent[0].text).not.toContain("Выручка");
    await handleCommand(fake, msg("/top", "5202"));
    expect(fake.sent[1].text).not.toContain("Молоко");
    expect(fake.sent[1].text).toContain("отправлять нечего");
  });

  it("/tugayapti: товары не больше минимума; без таких — «нет»; чужой магазин ничего не видит", async () => {
    await runDay(owner); // Молоко: остаток 17, минимум 30
    const other = await registerOwner("other@example.com");
    await link(owner.tenantId, owner.userId, 5701);
    await link(other.tenantId, other.userId, 5702);
    const fake = new FakeTelegram();
    await handleCommand(fake, msg("/tugayapti", "5701"));
    expect(fake.sent[0].text).toContain("Молоко — 17 шт (минимум 30)");
    await handleCommand(fake, msg("/tugayapti", "5702"));
    expect(fake.sent[1].text).toBe("Мало товара: нет");
  });

  it("/ombor: что купить; стоимость только владельцу; мало продаж — предупреждение; чужой магазин ничего не видит", async () => {
    await runDay(owner); // Молоко: остаток 17, минимум 30, закупка по 100, продажи за один день
    const admin = await makeUser(owner.tenantId, "ADMIN");
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    const other = await registerOwner("other@example.com");
    await link(owner.tenantId, owner.userId, 5801);
    await link(owner.tenantId, admin.userId, 5802);
    await link(owner.tenantId, keeper.userId, 5803, true);
    await link(other.tenantId, other.userId, 5804);

    const fake = new FakeTelegram();
    for (const chat of ["5801", "5802", "5803", "5804"]) await handleCommand(fake, msg("/ombor", chat));
    const [ownerText, adminText, keeperText, otherText] = fake.sent.map((m) => m.text);

    expect(ownerText).toContain("Закупка · Магазин Барака");
    expect(ownerText).toContain("Для прогноза мало продаж");
    expect(ownerText).toContain("⚠️ Молоко: купить 43 шт"); // минимум 30 × 2 − остаток 17
    expect(ownerText).toContain(`≈ 4${NBSP}300${NBSP}сум`);
    expect(ownerText).toContain(`Примерно на 4${NBSP}300${NBSP}сум`);
    for (const text of [adminText, keeperText]) {
      expect(text).toContain("Молоко: купить 43 шт");
      expect(text).not.toContain("≈");
      expect(text).not.toContain("Примерно на");
    }
    expect(otherText).toContain("Закупать ничего не нужно");
    expect(otherText).not.toContain("Молоко");
  });

  it("/ombor и /tugayapti: на узбекском; кассир и чат без магазина ничего не получают; общая пауза", async () => {
    await runDay(owner);
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    await link(owner.tenantId, owner.userId, 5901);
    await link(owner.tenantId, cashier.userId, 5902);
    await db.query("UPDATE notification_recipients SET locale = 'uz-Latn'");

    const fake = new FakeTelegram();
    const t0 = Date.now();
    await handleCommand(fake, msg("/ombor", "5901"), t0);
    expect(fake.sent[0].text).toContain("Xarid · Магазин Барака");
    expect(fake.sent[0].text).toContain("Молоко: 43 dona olish kerak");
    await handleCommand(fake, msg("/tugayapti", "5901"), t0 + 3_000); // общая пауза с другими командами отчётов
    expect(fake.sent[1].text).toContain("soniya");
    await handleCommand(fake, msg("/ombor", "5902")); // кассир
    expect(fake.sent[2].text).toContain("siz uchun ochiq");
    await handleCommand(fake, msg("/tugayapti", "5999")); // чат без магазина
    expect(fake.sent[3].text).toContain("Нет магазинов");
  });

  it("/smena: нет открытой смены — так и пишет; идущая смена — цифры с открытия, заголовок «Смена идёт»", async () => {
    const milk = await createProduct(owner.cookie, "Молоко");
    await receive(owner.cookie, milk, "20");
    await link(owner.tenantId, owner.userId, 5301);
    const fake = new FakeTelegram();
    const t0 = Date.now();
    await handleCommand(fake, msg("/smena", "5301"), t0);
    expect(fake.sent[0].text).toContain("нет открытой смены");

    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, milk, "1", "CASH");
    await handleCommand(fake, msg("/smena", "5301"), t0 + 20_000);
    expect(fake.sent[1].text).toContain("Смена идёт с");
    expect(fake.sent[1].text).toContain("кассир Owner");
    expect(fake.sent[1].text).toContain(`15${NBSP}000`);
    expect(fake.sent[1].text).toContain("Продаж: 1");
  });

  it("команды отчётов отвечают только подключённым с правом чатам и делят общую паузу", async () => {
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    await link(owner.tenantId, cashier.userId, 5401);
    const fake = new FakeTelegram();
    for (const c of ["/bugun", "/kecha", "/hafta", "/smena", "/top"]) await handleCommand(fake, msg(c, "5401"));
    await handleCommand(fake, msg("/bugun", "5999"));
    expect(fake.sent).toHaveLength(6);
    for (const m of fake.sent) expect(m.text).toContain("Нет магазинов, отчёты по которым вам доступны");

    await link(owner.tenantId, owner.userId, 5402);
    const t0 = Date.now();
    await handleCommand(fake, msg("/bugun", "5402"), t0);
    await handleCommand(fake, msg("/kecha", "5402"), t0 + 3_000);
    expect(fake.sent[7].text).toContain(`${REPORT_COOLDOWN_SEC} секунд`);
  });

  it("/til: выбор языка меняет язык только этого чата; ответы и справка переходят на узбекский и обратно", async () => {
    const other = await registerOwner("other@example.com");
    await link(owner.tenantId, owner.userId, 5501);
    await link(other.tenantId, other.userId, 5502);
    const fake = new FakeTelegram();

    await handleCommand(fake, msg("/til", "5501"));
    expect(fake.sent[0].buttons?.flat().map((b) => b.data)).toEqual(["lang:uz-Latn", "lang:ru"]);

    await handleUpdate(fake, press("lang:uz-Latn", "5501"));
    expect(fake.sent[1].text).toBe("Xabarlar tili: o‘zbekcha.");
    expect(await localeOfChat(5501)).toEqual(["uz-Latn"]);
    expect(await localeOfChat(5502)).toEqual(["ru"]);

    await handleCommand(fake, msg("/yordam", "5501"));
    expect(fake.sent[2].text).toContain("Buyruqlar");
    await handleCommand(fake, msg("/bugun", "5501"));
    expect(fake.sent[3].text).toContain("Tushum:");

    await handleUpdate(fake, press("lang:ru", "5501"));
    expect(await localeOfChat(5501)).toEqual(["ru"]);
    expect(fake.sent[4].text).toBe("Язык сообщений: русский.");
  });

  it("/til: мусорные данные кнопки ничего не меняют; чат без магазина язык не сохраняет", async () => {
    await link(owner.tenantId, owner.userId, 5601);
    const fake = new FakeTelegram();
    for (const data of ["lang:de", "lang:", "lang:xx"]) await handleUpdate(fake, press(data, "5601"));
    expect(fake.sent).toHaveLength(0);
    expect(await localeOfChat(5601)).toEqual(["ru"]);

    await handleCommand(fake, msg("/til", "5699"));
    expect(fake.sent[0].text).toContain("не подключён ни один магазин");
    await handleUpdate(fake, press("lang:uz-Latn", "5699"));
    expect(fake.sent).toHaveLength(1);
  });

  it("меню команд: имена допустимы для Telegram, описания на обоих языках, регистрируются uz по умолчанию и ru", async () => {
    for (const locale of ["uz-Latn", "ru"] as const) {
      const menu = commandMenu(locale);
      expect(menu.length).toBeGreaterThan(0);
      for (const m of menu) {
        expect(m.command).toMatch(/^[a-z0-9_]{1,32}$/);
        expect(m.description.length).toBeGreaterThan(0);
        expect(m.description.length).toBeLessThanOrEqual(256);
        expect(resolveCommand(m.command)).toBeDefined();
      }
    }
    expect(commandMenu("uz-Latn").map((m) => m.command)).toEqual(commandMenu("ru").map((m) => m.command));
    for (const name of ["bugun", "kecha", "hafta", "smena", "top", "sozlamalar", "til", "yordam"]) {
      expect(commandMenu("uz-Latn").map((m) => m.command)).toContain(name);
    }

    const fake = new FakeTelegram();
    expect(await registerBotCommands(fake)).toBe(true);
    expect(fake.menus.map((m) => m.languageCode)).toEqual([undefined, "ru"]);
    expect(fake.menus[0].commands[0].description).toBe("Bugungi hisobot");
    expect(fake.menus[1].commands[0].description).toBe("Отчёт за сегодня");
  });

  it("клиент Telegram: setCommands шлёт setMyCommands с языком; сбой сети — false, токен не утекает", async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = [];
    const client = createTelegramClient(TOKEN, (async (url: string, init: { body: string }) => {
      seen.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch);
    expect(await client.setCommands([{ command: "bugun", description: "x" }])).toBe(true);
    expect(await client.setCommands([{ command: "bugun", description: "x" }], "ru")).toBe(true);
    expect(seen[0].url).toMatch(/setMyCommands$/);
    expect(seen[0].body).toEqual({ commands: [{ command: "bugun", description: "x" }] });
    expect(seen[1].body).toMatchObject({ language_code: "ru" });

    const failing = createTelegramClient(TOKEN, (async () => {
      throw new Error(`request to https://api.telegram.org/bot${TOKEN}/setMyCommands failed`);
    }) as unknown as typeof fetch);
    expect(await failing.setCommands([])).toBe(false);
  });

  it("узбекские тексты не содержат русских букв в узбекской справке и описаниях меню", () => {
    const cyr = /[А-Яа-яЁё]/;
    expect(cyr.test(notifyMessages["uz-Latn"]["bot.help"])).toBe(false);
    for (const m of commandMenu("uz-Latn")) expect(cyr.test(m.description)).toBe(false);
  });
});

describe("настройки отчётов (этап 2): API", () => {
  const patch = (cookie: string, userId: string, body: unknown) =>
    recipientPatch(req("PATCH", `/api/v1/notifications/recipients/${userId}`, cookie, body), { params: Promise.resolve({ userId }) });
  const myState = async (cookie: string) => (await (await call(stateGet, "GET", "/api/v1/notifications", cookie)).json()).me;

  it("по умолчанию: основные блоки и топ товаров, ежедневно в 22:00, воскресенье", async () => {
    expect((await myState(owner.cookie)).settings).toEqual({ types: ["sales", "payments", "refunds", "top_products", "low_stock"], mode: "DAILY", minutes: 1320, weeklyDay: 7, morning: true, events: ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"] });
  });

  it("владелец меняет свои настройки; значения сохраняются в БД и возвращаются", async () => {
    const res = await patch(owner.cookie, owner.userId, { settings: { types: ["payments", "sales"], mode: "WEEKLY", minutes: 570, weeklyDay: 1 } });
    expect(res.status).toBe(200);
    expect((await res.json()).settings).toEqual({ types: ["sales", "payments"], mode: "WEEKLY", minutes: 570, weeklyDay: 1, morning: true, events: ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"] });
    const row = (await db.query("SELECT report_types, schedule_mode, send_minutes, weekly_day FROM notification_recipients WHERE user_id = $1", [owner.userId])).rows[0];
    expect(row).toEqual({ report_types: ["sales", "payments"], schedule_mode: "WEEKLY", send_minutes: 570, weekly_day: 1 });
    // Частичное изменение не сбрасывает остальное.
    expect((await (await patch(owner.cookie, owner.userId, { settings: { minutes: 600 } })).json()).settings).toEqual({ types: ["sales", "payments"], mode: "WEEKLY", minutes: 600, weeklyDay: 1, morning: true, events: ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"] });
    expect((await myState(owner.cookie)).settings.minutes).toBe(600);
  });

  it("неверные значения отклоняются, ничего не меняется", async () => {
    for (const settings of [{ types: [] }, { types: ["zzz"] }, { mode: "HOURLY" }, { minutes: 1337 }, { minutes: 1440 }, { weeklyDay: 9 }, { morning: "yes" }, { extra: 1 }]) {
      expect((await patch(owner.cookie, owner.userId, { settings })).status).toBe(422);
    }
    expect((await myState(owner.cookie)).settings.minutes).toBe(1320);
    expect((await myState(owner.cookie)).settings.morning).toBe(true);
  });

  it("утренняя сводка: выключатель через API сохраняется в БД и не сбрасывает остальные настройки", async () => {
    const res = await patch(owner.cookie, owner.userId, { settings: { morning: false } });
    expect(res.status).toBe(200);
    expect((await res.json()).settings).toMatchObject({ morning: false, mode: "DAILY", minutes: 1320 });
    expect((await db.query("SELECT morning_enabled FROM notification_recipients WHERE user_id = $1", [owner.userId])).rows[0].morning_enabled).toBe(false);
    expect((await myState(owner.cookie)).settings.morning).toBe(false);
    expect((await (await patch(owner.cookie, owner.userId, { settings: { minutes: 600 } })).json()).settings).toMatchObject({ morning: false, minutes: 600 });
  });

  it("чужие настройки менять нельзя: ни владельцу, ни администратору", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    expect((await patch(owner.cookie, admin.userId, { settings: { mode: "SHIFT_CLOSE" } })).status).toBe(403);
    expect((await patch(admin.cookie, owner.userId, { settings: { mode: "SHIFT_CLOSE" } })).status).toBe(403);
    expect((await patch(admin.cookie, admin.userId, { settings: { mode: "SHIFT_CLOSE" } })).status).toBe(200);
    expect((await myState(owner.cookie)).settings.mode).toBe("DAILY");
    expect((await myState(admin.cookie)).settings.mode).toBe("SHIFT_CLOSE");
  });

  it("другой магазин не видит и не меняет настройки: userId чужого tenant — 404 или 403", async () => {
    const other = await registerOwner("other@example.com");
    const res = await patch(other.cookie, owner.userId, { settings: { mode: "SHIFT_CLOSE" } });
    expect([403, 404]).toContain(res.status);
    expect((await myState(owner.cookie)).settings.mode).toBe("DAILY");
  });

  it("кладовщик: без разрешения нельзя; с разрешением — только «мало товара»; кассир — нельзя", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    expect((await patch(keeper.cookie, keeper.userId, { settings: { mode: "SHIFT_CLOSE" } })).status).toBe(403);
    expect((await patch(cashier.cookie, cashier.userId, { settings: { mode: "SHIFT_CLOSE" } })).status).toBe(403);
    expect((await patch(owner.cookie, keeper.userId, { enabled: true })).status).toBe(200);
    const res = await patch(keeper.cookie, keeper.userId, { settings: { types: ["sales", "payments", "low_stock"], mode: "SHIFT_CLOSE" } });
    expect(res.status).toBe(200);
    expect((await res.json()).settings.types).toEqual(["low_stock"]);
    expect((await db.query("SELECT report_types FROM notification_recipients WHERE user_id = $1", [keeper.userId])).rows[0].report_types).toEqual(["low_stock"]);
  });

  it("база сама отвергает недопустимые значения (CHECK)", async () => {
    await link(owner.tenantId, owner.userId, 7001);
    for (const set of ["send_minutes = 1337", "send_minutes = 1440", "weekly_day = 0", "weekly_day = 8", "schedule_mode = 'HOURLY'", "report_types = ARRAY[]::text[]", "report_types = ARRAY['zzz']"]) {
      await expect(db.query(`UPDATE notification_recipients SET ${set} WHERE user_id = $1`, [owner.userId])).rejects.toThrow();
    }
  });

  it("отправка по очереди учитывает выбранные блоки: только оплаты — без выручки и остатков", async () => {
    await link(owner.tenantId, owner.userId, 7101);
    await patch(owner.cookie, owner.userId, { settings: { types: ["payments"] } });
    await runDay(owner);
    const fake = new FakeTelegram();
    await due();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].text).toContain("Наличные");
    expect(fake.sent[0].text).not.toContain("Выручка");
    expect(fake.sent[0].text).not.toContain("Молоко");
  });
});

describe("отчёты по расписанию (этап 3)", () => {
  // «Сейчас» по Ташкенту: сегодняшняя дата (как её видит база) и заданное время.
  const today = () => tashkentDate(new Date());
  const clock = (hhmm: string, day = today()) => new Date(`${day}T${hhmm}:00+05:00`);
  const setMode = (userId: string, mode: string, minutes = 1320, weeklyDay = 7) =>
    db.query("UPDATE notification_recipients SET schedule_mode = $2, send_minutes = $3, weekly_day = $4 WHERE user_id = $1", [userId, mode, minutes, weeklyDay]);
  const kinds = async () =>
    (await db.query("SELECT kind, slot_minutes, report_date::text AS d, period_start::text AS p, store_id FROM daily_reports ORDER BY kind, d")).rows;

  beforeEach(() => {
    resetScheduleThrottle();
  });

  it("ежедневно в 22:00: до времени ничего, после — один отчёт; повторные проходы и более поздние часы дублей не дают", async () => {
    await runDay(owner);
    await link(owner.tenantId, owner.userId, 9001, true, "DAILY");

    expect(await runScheduledReports(clock("21:59"))).toMatchObject({ candidates: 1, due: 0, queued: 0 });
    expect(await outbox()).toHaveLength(0);

    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ due: 1, queued: 1, errors: 0 });
    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ due: 1, queued: 0 });
    expect(await runScheduledReports(clock("23:30"))).toMatchObject({ queued: 0 });
    // Закрытие смены даёт ещё и снимок SHIFT_CLOSE (сообщений по нему нет: получатель в режиме DAILY).
    expect((await kinds()).filter((k) => k.kind === "DAILY")).toEqual([expect.objectContaining({ kind: "DAILY", slot_minutes: 1320, d: today(), p: today() })]);
    expect(await outbox()).toHaveLength(1);

    const fake = new FakeTelegram();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].chatId).toBe("9001");
    expect(fake.sent[0].text).toContain("Магазин Барака");
    expect(fake.sent[0].text).toContain(`45${NBSP}000`);
    expect(fake.sent[0].text).toContain("Топ товаров:");
    expect(fake.sent[0].text).toContain("Молоко");
    // Доставленный отчёт не уходит повторно даже после новых проходов.
    await runScheduledReports(clock("23:45"));
    await due();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(1);
  });

  it("рабочий процесс был выключен: отчёт досылается в тот же день, на следующий день не переносится", async () => {
    await link(owner.tenantId, owner.userId, 9002, true, "DAILY");
    expect(await runScheduledReports(clock("23:50"))).toMatchObject({ queued: 1 });
    await db.query("TRUNCATE notification_outbox, daily_reports CASCADE");
    const tomorrow = new Date(clock("00:10").getTime() + 24 * 3600 * 1000);
    expect(await runScheduledReports(tomorrow)).toMatchObject({ due: 0, queued: 0 });
  });

  it("утреннее время: отчёт за вчерашний день; неделя — 7 дней, заканчивающихся днём отчёта", async () => {
    await link(owner.tenantId, owner.userId, 9003, true, "DAILY");
    await setMode(owner.userId, "DAILY", 9 * 60);
    expect(await runScheduledReports(clock("09:05"))).toMatchObject({ queued: 1 });
    const yesterday = new Date(`${today()}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    expect((await kinds())[0]).toMatchObject({ kind: "DAILY", slot_minutes: 540, d: yesterday.toISOString().slice(0, 10) });

    await db.query("TRUNCATE notification_outbox, daily_reports CASCADE");
    const weekday = new Date(`${today()}T12:00:00+05:00`).getUTCDay() || 7;
    await setMode(owner.userId, "WEEKLY", 1320, weekday);
    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ queued: 1 });
    const start = new Date(`${today()}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 6);
    expect((await kinds())[0]).toMatchObject({ kind: "WEEKLY", d: today(), p: start.toISOString().slice(0, 10) });
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    expect(fake.sent[0].text).toMatch(/Отчёт за \d\d\.\d\d\.\d{4}–\d\d\.\d\d\.\d{4}/);

    // В другой день недели недельный отчёт не уходит.
    await db.query("TRUNCATE notification_outbox, daily_reports CASCADE");
    await setMode(owner.userId, "WEEKLY", 1320, (weekday % 7) + 1);
    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ due: 0, queued: 0 });
  });

  // Вчерашний день: карточная продажа 15 000 (себестоимость 100); наличная 30 000 отнесена на ту же дату неделей раньше (8 дней назад).
  const yesterdayAndLastWeek = async () => {
    await runDay(owner);
    await db.query("UPDATE sales SET created_at = created_at - interval '1 day' WHERE total = 15000");
    await db.query("UPDATE sales SET created_at = created_at - interval '8 days' WHERE total = 30000");
    await db.query("TRUNCATE notification_outbox, daily_reports CASCADE"); // отчёт закрытия смены не нужен
  };

  // «Лежачий» товар: Сахар, остаток 5 по цене прихода 200, последнее движение 40 дней назад.
  const addDormantSugar = async () => {
    const sugar = await createProduct(owner.cookie, "Сахар");
    expect((await call(purchasesPost, "POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: sugar, qty: "5", unitCost: "200" }] })).status).toBe(201);
    await db.query("UPDATE stock_movements SET created_at = created_at - interval '40 days' WHERE product_id = $1", [sugar]);
  };
  const textsOf = (fake: FakeTelegram, chatId: string) => fake.sent.filter((m) => m.chatId === chatId).map((m) => m.text);

  it("утренняя сводка и закупка в 09:00: вчерашний день, средний чек, сравнение, топ по прибыли, «лежачие» товары; деньги по ролям; дублей нет", async () => {
    await yesterdayAndLastWeek();
    await addDormantSugar();
    const admin = await makeUser(owner.tenantId, "ADMIN");
    await link(owner.tenantId, owner.userId, 9101, true, "SHIFT_CLOSE", true);
    await link(owner.tenantId, admin.userId, 9102, true, "SHIFT_CLOSE", true);

    expect(await runScheduledReports(clock("08:59"))).toMatchObject({ candidates: 2, due: 0, queued: 0 });
    expect(await runScheduledReports(clock("09:00"))).toMatchObject({ due: 4, queued: 4, errors: 0 }); // у каждого сводка и закупка
    expect(await runScheduledReports(clock("09:30"))).toMatchObject({ due: 4, queued: 0 }); // повторный проход дублей не даёт
    const yesterday = new Date(`${today()}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    expect(await kinds()).toEqual([
      expect.objectContaining({ kind: "MORNING", slot_minutes: 540, d: yesterday.toISOString().slice(0, 10) }),
      expect.objectContaining({ kind: "MORNING_BUY", slot_minutes: 540, d: yesterday.toISOString().slice(0, 10) }),
    ]);

    const fake = new FakeTelegram();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(4);
    const ownerTexts = textsOf(fake, "9101");
    const adminTexts = textsOf(fake, "9102");
    const ownerText = ownerTexts.find((t) => t.includes("Итоги вчера"))!;
    const adminSummary = adminTexts.find((t) => t.includes("Итоги вчера"))!;

    // Закупка вторым сообщением: владельцу со стоимостью, администратору без неё.
    const ownerBuy = ownerTexts.find((t) => t.includes("Закупка ·"))!;
    const adminBuy = adminTexts.find((t) => t.includes("Закупка ·"))!;
    expect(ownerBuy).toContain("⚠️ Молоко: купить 43 шт");
    expect(ownerBuy).toContain(`≈ 4${NBSP}300${NBSP}сум`);
    expect(adminBuy).toContain("Молоко: купить 43 шт");
    expect(adminBuy).not.toContain("≈");
    expect(adminBuy).not.toContain("Примерно на");

    // Топ по прибыли и «лежачие» товары.
    expect(ownerText).toContain("Топ-5 по прибыли:");
    expect(ownerText).toContain(`1. Молоко — 1 шт · прибыль 14${NBSP}900${NBSP}сум`);
    expect(ownerText).toContain("Без движения 30+ дней (1):");
    expect(ownerText).toContain("Сахар — 5 шт");
    expect(ownerText).toContain(`Заморожено в остатках: 1${NBSP}000${NBSP}сум`);
    expect(adminSummary).toContain("Сахар — 5 шт"); // список администратору виден,
    expect(adminSummary).not.toContain("Заморожено"); // а закупочные деньги и топ по прибыли — нет
    expect(adminSummary).not.toContain("Топ-5");

    expect(ownerText).toContain("Итоги вчера");
    expect(ownerText).toContain(`Выручка: 15${NBSP}000${NBSP}сум`);
    expect(ownerText).toContain(`Чеков: 1 · средний чек: 15${NBSP}000${NBSP}сум`);
    expect(ownerText).toMatch(/К тому же дню прошлой недели \(\d\d\.\d\d\.\d{4}\): −50%/);
    expect(ownerText).toContain(`−50% (было 30${NBSP}000${NBSP}сум)`);
    expect(ownerText).toContain(`Прибыль: 14${NBSP}900${NBSP}сум · маржа 99,3%`);
    expect(ownerText).toContain(`Карта (по данным кассы): 15${NBSP}000${NBSP}сум`);
    // Администратор: те же продажи, но без прибыли и маржи (D19).
    expect(adminSummary).toContain(`Выручка: 15${NBSP}000${NBSP}сум`);
    expect(adminSummary).not.toContain("Прибыль");
    expect(adminSummary).not.toContain("маржа");
  });

  it("топ по прибыли: товар с неизвестной себестоимостью не попадает, прибыль всей сводки скрыта", async () => {
    const bread = await createProduct(owner.cookie, "Хлеб"); // без прихода: себестоимость неизвестна
    const milk = await createProduct(owner.cookie, "Молоко");
    await receive(owner.cookie, milk, "20");
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, bread, "1", "CASH");
    await sell(owner.cookie, shiftId, milk, "1", "CARD");
    expect((await closeShift(owner.cookie, shiftId, "15000")).status).toBe(200);
    await db.query("UPDATE sales SET created_at = created_at - interval '1 day'");
    await db.query("TRUNCATE notification_outbox, daily_reports CASCADE");
    await link(owner.tenantId, owner.userId, 9109, true, "SHIFT_CLOSE", true);

    await runScheduledReports(clock("09:00"));
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    const summary = textsOf(fake, "9109").find((t) => t.includes("Итоги вчера"))!;
    expect(summary).toContain(`1. Молоко — 1 шт · прибыль 14${NBSP}900${NBSP}сум`);
    expect(summary).not.toContain("Хлеб");
    expect(summary).not.toContain("Прибыль:"); // как и в остальных отчётах: при неизвестной себестоимости прибыль скрыта целиком
  });

  it("утренняя сводка на узбекском; вечерний отчёт и сводка независимы", async () => {
    await yesterdayAndLastWeek();
    await link(owner.tenantId, owner.userId, 9103, true, "DAILY", true);
    await db.query("UPDATE notification_recipients SET locale = 'uz-Latn' WHERE user_id = $1", [owner.userId]);

    expect(await runScheduledReports(clock("09:00"))).toMatchObject({ due: 2, queued: 2 }); // сводка и закупка; вечерний DAILY в 22:00 ещё не пора
    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ due: 3, queued: 1 }); // утренние уже есть, добавился вечерний
    expect((await kinds()).map((k) => k.kind).sort()).toEqual(["DAILY", "MORNING", "MORNING_BUY"]);

    const fake = new FakeTelegram();
    await dispatchDue(fake);
    const morning = fake.sent.find((m) => m.text.includes("Kecha natijalari"))!;
    expect(morning.text).toContain("Tushum:");
    expect(morning.text).toContain("o‘rtacha chek");
    expect(morning.text).toContain("marja");
    expect(fake.sent.find((m) => m.text.includes("Xarid ·"))!.text).toContain("Молоко: 43 dona olish kerak");
    expect(fake.sent).toHaveLength(3);
  });

  it("за вчера не было ни продаж, ни возвратов: сообщение не отправляется (отменяется), пустых нет", async () => {
    await link(owner.tenantId, owner.userId, 9104, true, "SHIFT_CLOSE", true);
    expect(await runScheduledReports(clock("09:00"))).toMatchObject({ queued: 2 }); // сводка и закупка
    const fake = new FakeTelegram();
    expect(await dispatchDue(fake)).toMatchObject({ sent: 0, cancelled: 2 }); // ни продаж, ни закупать нечего
    expect(fake.sent).toHaveLength(0);
    for (const o of await outbox()) expect(o).toMatchObject({ status: "CANCELLED", last_error: "nothing to report" });
  });

  it("выключатель: без утреннего включения и без вечернего режима получателя в планировщике нет; кладовщик получает только закупку без денег", async () => {
    await yesterdayAndLastWeek();
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 9105, true, "SHIFT_CLOSE", false);
    await link(owner.tenantId, keeper.userId, 9106, true, "SHIFT_CLOSE", true);
    expect(await runScheduledReports(clock("09:00"))).toMatchObject({ candidates: 1, due: 1, queued: 1 }); // только кладовщик, и только закупка
    expect((await kinds()).map((k) => k.kind)).toEqual(["MORNING_BUY"]);
    const fake = new FakeTelegram();
    expect(await dispatchDue(fake)).toMatchObject({ sent: 1, cancelled: 0 });
    expect(fake.sent[0].chatId).toBe("9106");
    expect(fake.sent[0].text).toContain("Молоко: купить 43 шт");
    expect(fake.sent[0].text).not.toContain("≈");
    expect(fake.sent[0].text).not.toContain("Итоги вчера");
  });

  it("/sozlamalar: строка и кнопка утренней сводки и закупки, нажатие переключает и сохраняет; только для своей привязки и своего чата", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 9107, true, "SHIFT_CLOSE", true);
    await link(owner.tenantId, keeper.userId, 9108, true, "SHIFT_CLOSE", true);
    const msg = (text: string, chatId: string): TelegramUpdate => ({ updateId: 1, chatId, chatType: "private", text });
    const press = (data: string, chatId: string): TelegramUpdate => ({ updateId: 1, chatId, chatType: "private", text: null, callback: { id: "cb", data, messageId: 55 } });
    const morning = async (userId: string) => (await db.query("SELECT morning_enabled FROM notification_recipients WHERE user_id = $1", [userId])).rows[0].morning_enabled as boolean;

    const fake = new FakeTelegram();
    await handleCommand(fake, msg("/sozlamalar", "9107"));
    expect(fake.sent[0].text).toContain("Утренняя сводка и закупка (09:00): включена");
    const buttons = fake.sent[0].buttons!.flat().map((b) => b.data);
    expect(buttons).toContain(`set:o:1:${owner.userId}`);

    await handleUpdate(fake, press(`set:o:1:${owner.userId}`, "9107"));
    expect(await morning(owner.userId)).toBe(false);
    expect(fake.edited[0].text).toContain("Утренняя сводка и закупка (09:00): выключена");
    await handleUpdate(fake, press(`set:o:1:${owner.userId}`, "9107"));
    expect(await morning(owner.userId)).toBe(true);

    // Кладовщик тоже видит выключатель (он управляет закупкой) и меняет его у себя.
    await handleCommand(fake, msg("/sozlamalar", "9108"));
    expect(fake.sent[1].text).toContain("Утренняя сводка и закупка (09:00): включена");
    await handleUpdate(fake, press(`set:o:1:${keeper.userId}`, "9108"));
    expect(await morning(keeper.userId)).toBe(false);
    // Чужой чат не может переключить чужую привязку.
    await handleUpdate(fake, press(`set:o:1:${owner.userId}`, "9108"));
    expect(await morning(owner.userId)).toBe(true);
  });

  it("режимы не пересекаются: после закрытия смены — только SHIFT_CLOSE, по расписанию — только DAILY и WEEKLY", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    await link(owner.tenantId, owner.userId, 9004, true, "DAILY");
    await link(owner.tenantId, admin.userId, 9005, true, "SHIFT_CLOSE");
    await runDay(owner);
    const afterClose = await outbox();
    expect(afterClose.map((r) => r.user_id)).toEqual([admin.userId]);

    await runScheduledReports(clock("22:00"));
    const all = await outbox();
    expect(all.map((r) => r.user_id).sort()).toEqual([admin.userId, owner.userId].sort());
    expect((await kinds()).map((k) => k.kind).sort()).toEqual(["DAILY", "SHIFT_CLOSE"]);
  });

  it("смена времени в тот же день не даёт второго отчёта", async () => {
    await link(owner.tenantId, owner.userId, 9006, true, "DAILY");
    await runScheduledReports(clock("22:00"));
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(1);
    await setMode(owner.userId, "DAILY", 23 * 60);
    expect(await runScheduledReports(clock("23:05"))).toMatchObject({ due: 1, queued: 0 });
    expect(await outbox()).toHaveLength(1);
  });

  it("магазины изолированы: каждому чату — отчёт только своего магазина, данные не смешиваются", async () => {
    await runDay(owner);
    const other = await registerOwner("other@example.com");
    await db.query("UPDATE stores SET name = 'Другой магазин' WHERE tenant_id = $1", [other.tenantId]);
    await link(owner.tenantId, owner.userId, 9101, true, "DAILY");
    await link(other.tenantId, other.userId, 9102, true, "DAILY");

    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ queued: 2, errors: 0 });
    const reportsByStore = await kinds();
    expect(new Set(reportsByStore.map((r) => r.store_id)).size).toBe(2);
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    const mine = fake.sent.find((m) => m.chatId === "9101")!;
    const theirs = fake.sent.find((m) => m.chatId === "9102")!;
    expect(mine.text).toContain("Магазин Барака");
    expect(mine.text).toContain(`45${NBSP}000`);
    expect(theirs.text).toContain("Другой магазин");
    expect(theirs.text).toContain("Продаж: 0");
    expect(theirs.text).not.toContain("Молоко");
    expect(theirs.text).not.toContain(`45${NBSP}000`);
    expect(theirs.text).not.toContain("Барака");
    // Каждое сообщение очереди принадлежит снимку своего же магазина.
    const { rows } = await db.query(
      `SELECT count(*)::int AS bad FROM notification_outbox o JOIN daily_reports d ON d.id = o.report_id JOIN users u ON u.id = o.user_id
       WHERE d.store_id <> u.store_id OR d.tenant_id <> u.tenant_id`,
    );
    expect(rows[0].bad).toBe(0);
  });

  it("не получают: отключённый получатель, неактивный сотрудник, кассир, отвязанный чат, кладовщик без разрешения", async () => {
    const off = await makeUser(owner.tenantId, "ADMIN");
    const inactive = await makeUser(owner.tenantId, "ADMIN", false);
    const cashier = await makeUser(owner.tenantId, "CASHIER");
    const unlinked = await makeUser(owner.tenantId, "ADMIN");
    const keeperNo = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, off.userId, 9201, false, "DAILY");
    await link(owner.tenantId, inactive.userId, 9202, true, "DAILY");
    await link(owner.tenantId, cashier.userId, 9203, true, "DAILY");
    await link(owner.tenantId, unlinked.userId, 9204, true, "DAILY");
    await db.query("UPDATE notification_recipients SET chat_id = NULL WHERE user_id = $1", [unlinked.userId]);
    await link(owner.tenantId, keeperNo.userId, 9205, false, "DAILY");
    expect(await runScheduledReports(clock("22:00"))).toMatchObject({ candidates: 0, queued: 0 });
    expect(await outbox()).toHaveLength(0);
  });

  it("кладовщик с разрешением получает только «мало товара»; администратору прибыль не показывается", async () => {
    await runDay(owner);
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    const admin = await makeUser(owner.tenantId, "ADMIN");
    await link(owner.tenantId, keeper.userId, 9301, true, "DAILY");
    await link(owner.tenantId, admin.userId, 9302, true, "DAILY");
    await db.query("UPDATE notification_recipients SET report_types = ARRAY['sales','profit','cashiers','top_products','low_stock'] WHERE user_id = $1", [admin.userId]);
    await runScheduledReports(clock("22:00"));
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    const k = fake.sent.find((m) => m.chatId === "9301")!.text;
    const a = fake.sent.find((m) => m.chatId === "9302")!.text;
    expect(k).toContain("Молоко");
    expect(k).not.toContain("Выручка");
    expect(a).toContain("Кассиры:");
    expect(a).toContain("Топ товаров:");
    expect(a).not.toContain("Прибыль");
  });

  it("сбой Telegram: сообщение остаётся в очереди и уходит при повторе ровно один раз", async () => {
    await link(owner.tenantId, owner.userId, 9401, true, "DAILY");
    await runScheduledReports(clock("22:00"));
    const fake = new FakeTelegram();
    fake.queue.push({ ok: false, kind: "retry", error: "Telegram 502: Bad Gateway" });
    await dispatchDue(fake);
    expect((await outbox())[0]).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(fake.sent).toHaveLength(0);
    await due();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(1);
    expect((await outbox())[0].status).toBe("SENT");
    await runScheduledReports(clock("22:30"));
    await due();
    await dispatchDue(fake);
    expect(fake.sent).toHaveLength(1);
  });

  it("рабочий цикл: планировщик запускается из runCycle и ставит отчёт, а отправка уходит в том же проходе", async () => {
    await link(owner.tenantId, owner.userId, 9501, true, "DAILY");
    const fake = new FakeTelegram();
    const summary = await runCycle(fake, { now: clock("22:00") });
    expect(summary.scheduled).toBe(1);
    expect(summary.sent).toBe(1);
    expect((await runCycle(fake, { now: clock("22:00") })).scheduled).toBe(0);
  });
});

describe("содержимое отчёта за период (этап 3)", () => {
  const storeOf = async (tenantId: string) => (await db.query("SELECT id, name FROM stores WHERE tenant_id = $1", [tenantId])).rows[0] as { id: string; name: string };
  const snapshotNow = async () => {
    const store = await storeOf(owner.tenantId);
    return withTenant(owner.tenantId, (tx) => buildSnapshot(tx, { storeId: store.id, storeName: store.name, reportDate: tashkentDate(new Date()) }));
  };
  const saleIdOf = async (productId: string) =>
    (await db.query("SELECT s.id FROM sales s JOIN sale_items i ON i.sale_id = s.id WHERE i.product_id = $1 ORDER BY s.created_at LIMIT 1", [productId])).rows[0].id as string;

  // Молоко: 2 шт наличными (30 000) и хлеб: 1 шт картой (15 000); потом возврат 1 шт молока наличными. Себестоимость 100 за штуку.
  async function dayWithRefund() {
    const milk = await createProduct(owner.cookie, "Молоко", "0");
    const bread = await createProduct(owner.cookie, "Хлеб", "0");
    await receive(owner.cookie, milk, "20");
    await receive(owner.cookie, bread, "20");
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, milk, "2", "CASH");
    await sell(owner.cookie, shiftId, bread, "1", "CARD");
    const saleId = await saleIdOf(milk);
    const items = await (
      await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, owner.cookie), { params: Promise.resolve({ id: saleId }) })
    ).json();
    const saleItemId = items.items.find((i: { productId: string }) => i.productId === milk).saleItemId as string;
    const res = await refundsPost(
      req("POST", `/api/v1/sales/${saleId}/refunds`, owner.cookie, {
        clientUuid: randomUUID(),
        shiftId,
        reason: "Brak",
        items: [{ saleItemId, qty: "1" }],
        payments: [{ method: "CASH", amount: "15000.00" }],
      }),
      { params: Promise.resolve({ id: saleId }) },
    );
    expect(res.status).toBe(201);
    return { milk, bread, shiftId };
  }

  it("выручка, оплаты, топ товаров, кассиры и прибыль считаются с учётом возврата", async () => {
    await dayWithRefund();
    const s = await snapshotNow();
    expect(s).toMatchObject({ version: 2, salesCount: 2, revenue: "30000.00", cash: "15000.00", card: "15000.00", refundsCount: 1, refundsTotal: "15000.00" });
    // Молоко: продано 2, возвращено 1 → 1 шт на 15 000; хлеб 1 шт на 15 000; при равенстве — по названию.
    expect(s.topProducts).toEqual([
      { productId: expect.any(String), name: "Молоко", unitCode: "pcs", qty: "1.000", amount: "15000.00" },
      { productId: expect.any(String), name: "Хлеб", unitCode: "pcs", qty: "1.000", amount: "15000.00" },
    ]);
    expect(s.cashiers).toEqual([{ userId: owner.userId, name: "Owner", salesCount: 2, revenue: "45000.00", refunds: "15000.00" }]);
    // Прибыль: (45 000 − 3×100) − (15 000 − 1×100) = 29 800.
    expect(s.profit).toBe("29800.00");
  });

  it("если себестоимость хотя бы одной позиции неизвестна (0), прибыль не показывается совсем", async () => {
    const { milk } = await dayWithRefund();
    await db.query("UPDATE sale_items SET cost_at_sale = 0 WHERE product_id = $1", [milk]);
    const s = await snapshotNow();
    expect(s.profit).toBeUndefined();
    expect(s.revenue).toBe("30000.00");
    const text = renderReportForRole({ snapshot: s, role: "OWNER", locale: "ru", types: ["sales", "profit"] })!;
    expect(text).toContain("Выручка");
    expect(text).not.toContain("Прибыль");
  });

  it("без продаж: прибыли нет, топ и кассиры пусты, отчёт не ломается", async () => {
    const s = await snapshotNow();
    expect(s).toMatchObject({ salesCount: 0, revenue: "0.00", topProducts: [], cashiers: [] });
    expect(s.profit).toBeUndefined();
    const text = renderReportForRole({ snapshot: s, role: "OWNER", locale: "ru", types: ["profit", "top_products", "cashiers"] })!;
    expect(text).toContain("За период по выбранным блокам данных нет");
  });

  it("прибыль видит только владелец, даже если блок выбран; сводка по кассирам и топ — владелец и администратор", async () => {
    await dayWithRefund();
    const s = await snapshotNow();
    const types = ["sales", "profit", "top_products", "cashiers"] as const;
    const owner_ = renderReportForRole({ snapshot: s, role: "OWNER", locale: "ru", types })!;
    const admin = renderReportForRole({ snapshot: s, role: "ADMIN", locale: "ru", types })!;
    expect(owner_).toContain(`Прибыль (по себестоимости): 29${NBSP}800`);
    expect(owner_).toContain("Кассиры:");
    expect(owner_).toContain(`Owner: чеков 2, 45${NBSP}000`);
    expect(owner_).toContain(`возвраты 15${NBSP}000`);
    expect(owner_).toContain("1. Молоко — 1 шт, 15");
    expect(admin).not.toContain("Прибыль");
    expect(admin).toContain("Кассиры:");
    expect(renderReportForRole({ snapshot: s, role: "STOREKEEPER", locale: "ru", types })).toBeNull();
  });

  it("период: за неделю суммируются продажи семи дней, а возврат и топ считаются за тот же период", async () => {
    await dayWithRefund();
    const store = await storeOf(owner.tenantId);
    const day = tashkentDate(new Date());
    const start = new Date(`${day}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 6);
    const week = await withTenant(owner.tenantId, (tx) =>
      buildSnapshot(tx, { storeId: store.id, storeName: store.name, reportDate: day, periodStart: start.toISOString().slice(0, 10) }),
    );
    expect(week.periodStart).toBe(start.toISOString().slice(0, 10));
    expect(week).toMatchObject({ salesCount: 2, revenue: "30000.00" });
    // Тот же период, но заканчивающийся неделю назад, — пусто.
    const past = new Date(`${day}T00:00:00Z`);
    past.setUTCDate(past.getUTCDate() - 8);
    const old = await withTenant(owner.tenantId, (tx) =>
      buildSnapshot(tx, { storeId: store.id, storeName: store.name, reportDate: past.toISOString().slice(0, 10), periodStart: past.toISOString().slice(0, 10) }),
    );
    expect(old).toMatchObject({ salesCount: 0, revenue: "0.00" });
  });

  it("узбекский текст с новыми блоками собирается", async () => {
    await dayWithRefund();
    const text = renderReportForRole({ snapshot: await snapshotNow(), role: "OWNER", locale: "uz-Latn", types: ["top_products", "cashiers", "profit"] })!;
    expect(text).toContain("Eng ko‘p sotilgan tovarlar:");
    expect(text).toContain("Kassirlar:");
    expect(text).toContain("Foyda");
  });

  it("чужой магазин не попадает в отчёт: данные другого tenant не видны под RLS", async () => {
    await dayWithRefund();
    const other = await registerOwner("other@example.com");
    const otherStore = await storeOf(other.tenantId);
    const s = await withTenant(other.tenantId, (tx) => buildSnapshot(tx, { storeId: otherStore.id, storeName: otherStore.name, reportDate: tashkentDate(new Date()) }));
    expect(s).toMatchObject({ salesCount: 0, revenue: "0.00", topProducts: [], cashiers: [] });
    // Даже со «своим» storeId, но под чужим tenant, данные первого магазина не видны.
    const mine = await storeOf(owner.tenantId);
    const leaked = await withTenant(other.tenantId, (tx) => buildSnapshot(tx, { storeId: mine.id, storeName: mine.name, reportDate: tashkentDate(new Date()) }));
    expect(leaked).toMatchObject({ salesCount: 0, revenue: "0.00", topProducts: [], cashiers: [] });
    expect(leaked.profit).toBeUndefined();
  });
});

describe("настройки отчётов (этап 2): бот", () => {
  const msg = (text: string, chatId: string): TelegramUpdate => ({ updateId: 1, chatId, chatType: "private", text });
  const press = (data: string, chatId: string, messageId = 77, chatType = "private"): TelegramUpdate => ({
    updateId: 1,
    chatId,
    chatType,
    text: null,
    callback: { id: "cb", data, messageId },
  });
  const row = async (userId: string) =>
    (await db.query("SELECT report_types, schedule_mode, send_minutes, weekly_day FROM notification_recipients WHERE user_id = $1", [userId])).rows[0];
  const buttonData = (b: SendOptions["buttons"]) => (b ?? []).flat().map((x) => x.data);
  const renameStore = (tenantId: string, name: string) => db.query("UPDATE stores SET name = $2 WHERE tenant_id = $1", [tenantId, name]);

  beforeEach(() => {
    resetBotState();
  });

  it("/settings: экран с текущими значениями, кнопками блоков, режимов и времени", async () => {
    await link(owner.tenantId, owner.userId, 7201, true, "DAILY");
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/settings", "7201"));
    expect(fake.sent).toHaveLength(1);
    const text = fake.sent[0].text;
    expect(text).toContain("Настройки отчётов: Магазин Барака");
    expect(text).toContain("Каждый день");
    expect(text).toContain("22:00 (Ташкент)");
    expect(text).toContain("Время указано по Ташкенту");
    const data = buttonData(fake.sent[0].buttons);
    for (const d of ["sales", "payments", "refunds", "profit", "top_products", "cashiers", "low_stock"]) expect(data).toContain(`set:t:${d}:${owner.userId}`);
    expect(data).toEqual(expect.arrayContaining([`set:m:DAILY:${owner.userId}`, `set:m:WEEKLY:${owner.userId}`, `set:m:SHIFT_CLOSE:${owner.userId}`, `set:d:-60:${owner.userId}`, `set:d:30:${owner.userId}`]));
    expect(data.some((d) => d.startsWith("set:w:"))).toBe(false);
    for (const d of data) expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64);
  });

  it("кнопки меняют блоки на месте (editMessage) и сохраняют в БД; последний блок не снимается", async () => {
    await link(owner.tenantId, owner.userId, 7301);
    const fake = new FakeTelegram();
    await handleUpdate(fake, press(`set:t:sales:${owner.userId}`, "7301"));
    expect(fake.sent).toHaveLength(0);
    expect(fake.edited).toHaveLength(1);
    expect(fake.edited[0]).toMatchObject({ chatId: "7301", messageId: 77 });
    expect(fake.edited[0].text).not.toContain("Продажи и выручка");
    expect((await row(owner.userId)).report_types).toEqual(["payments", "refunds", "top_products", "low_stock"]);

    await handleUpdate(fake, press(`set:t:payments:${owner.userId}`, "7301"));
    await handleUpdate(fake, press(`set:t:refunds:${owner.userId}`, "7301"));
    await handleUpdate(fake, press(`set:t:low_stock:${owner.userId}`, "7301"));
    await handleUpdate(fake, press(`set:t:top_products:${owner.userId}`, "7301"));
    expect((await row(owner.userId)).report_types).toEqual(["top_products"]);
    expect(fake.answered).toHaveLength(5);
  });

  it("режим, время со сдвигом по кругу суток и день недели", async () => {
    await link(owner.tenantId, owner.userId, 7401);
    const fake = new FakeTelegram();
    await handleUpdate(fake, press(`set:m:WEEKLY:${owner.userId}`, "7401"));
    expect(fake.edited[0].text).toContain("Раз в неделю");
    expect(fake.edited[0].text).toContain("День недели: воскресенье");
    expect(buttonData(fake.edited[0].buttons)).toContain(`set:w:3:${owner.userId}`);

    await handleUpdate(fake, press(`set:w:3:${owner.userId}`, "7401"));
    expect(fake.edited[1].text).toContain("День недели: среда");
    await handleUpdate(fake, press(`set:d:60:${owner.userId}`, "7401"));
    await handleUpdate(fake, press(`set:d:60:${owner.userId}`, "7401"));
    expect(fake.edited[3].text).toContain("Время: 00:00 (Ташкент)");
    await handleUpdate(fake, press(`set:d:-30:${owner.userId}`, "7401"));
    expect(await row(owner.userId)).toMatchObject({ schedule_mode: "WEEKLY", weekly_day: 3, send_minutes: 1410 });

    await handleUpdate(fake, press(`set:m:SHIFT_CLOSE:${owner.userId}`, "7401"));
    const last = fake.edited[fake.edited.length - 1];
    expect(last.text).not.toContain("Время:");
    expect(buttonData(last.buttons).some((d) => d.startsWith("set:d:") || d.startsWith("set:w:"))).toBe(false);
  });

  it("поддельные и неверные кнопки ничего не меняют", async () => {
    const other = await registerOwner("other@example.com");
    await link(owner.tenantId, owner.userId, 7501);
    await link(other.tenantId, other.userId, 7502);
    const fake = new FakeTelegram();
    const before = await row(owner.userId);
    // Чужой чат подставляет id владельца; несуществующий чат; мусорные значения; отсутствующий id.
    await handleUpdate(fake, press(`set:t:sales:${owner.userId}`, "7502"));
    await handleUpdate(fake, press(`set:m:SHIFT_CLOSE:${owner.userId}`, "7777"));
    await handleUpdate(fake, press(`set:s:${owner.userId}`, "7502"));
    for (const bad of ["set:t:zzz:", "set:m:HOURLY:", "set:d:999:", "set:d:-61:", "set:w:0:", "set:w:8:", "set:w:x:"]) {
      await handleUpdate(fake, press(`${bad}${owner.userId}`, "7501"));
    }
    await handleUpdate(fake, press("set:t:sales:", "7501"));
    await handleUpdate(fake, press("set:t:sales:not-a-uuid", "7501"));
    await handleUpdate(fake, press("set", "7501"));
    expect(await row(owner.userId)).toEqual(before);
    expect(await row(other.userId)).toEqual(before);
    // Подделка, пустые и битые id получают «недоступно»; верный id с неверным значением игнорируется молча.
    const shown = [...fake.sent, ...fake.edited].map((m) => m.text);
    expect(shown.filter((t) => t.includes("недоступны"))).toHaveLength(6);
    expect(shown.every((t) => !t.includes("Барака") || t.includes("недоступны"))).toBe(true);
  });

  it("отключённый сотрудник и кладовщик без разрешения настроек не получают и не меняют", async () => {
    const inactive = await makeUser(owner.tenantId, "ADMIN", false);
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, inactive.userId, 7601);
    await link(owner.tenantId, keeper.userId, 7602, false, "DAILY");
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/settings", "7601"));
    await handleUpdate(fake, press(`set:t:sales:${inactive.userId}`, "7601"));
    await handleUpdate(fake, msg("/settings", "7602"));
    await handleUpdate(fake, press(`set:m:SHIFT_CLOSE:${keeper.userId}`, "7602"));
    const texts = [...fake.sent, ...fake.edited].map((m) => m.text);
    expect(texts.filter((t) => t.includes("Нет магазинов, отчёты по которым вам доступны") || t.includes("недоступны"))).toHaveLength(4);
    expect((await row(inactive.userId)).report_types).toEqual(["sales", "payments", "refunds", "low_stock", "top_products"]);
    expect((await row(keeper.userId)).schedule_mode).toBe("DAILY");
  });

  it("кладовщику с разрешением доступен только блок «Мало товара»; деньги включить нельзя", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, keeper.userId, 7701, true);
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/settings", "7701"));
    const data = buttonData(fake.sent[0].buttons);
    expect(data.filter((d) => d.startsWith("set:t:"))).toEqual([`set:t:low_stock:${keeper.userId}`]);
    await handleUpdate(fake, press(`set:t:sales:${keeper.userId}`, "7701"));
    expect((await row(keeper.userId)).report_types).toEqual(["low_stock"]);
  });

  it("несколько магазинов: сначала выбор магазина, затем настройки именно его", async () => {
    const other = await registerOwner("other@example.com");
    await renameStore(other.tenantId, "Другой магазин");
    await link(owner.tenantId, owner.userId, 7800, true, "DAILY");
    await link(other.tenantId, other.userId, 7800, true, "DAILY");
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/settings", "7800"));
    expect(fake.sent[0].text).toContain("Для какого магазина");
    expect(buttonData(fake.sent[0].buttons)).toEqual(expect.arrayContaining([`set:s:${owner.userId}`, `set:s:${other.userId}`]));
    await handleUpdate(fake, press(`set:s:${other.userId}`, "7800"));
    expect(fake.edited[0].text).toContain("Настройки отчётов: Другой магазин");
    await handleUpdate(fake, press(`set:m:SHIFT_CLOSE:${other.userId}`, "7800"));
    expect((await row(other.userId)).schedule_mode).toBe("SHIFT_CLOSE");
    expect((await row(owner.userId)).schedule_mode).toBe("DAILY");
  });

  it("не удалось отредактировать сообщение — экран приходит новым сообщением", async () => {
    await link(owner.tenantId, owner.userId, 7901);
    const fake = new FakeTelegram();
    fake.queue.push({ ok: false, kind: "permanent", error: "message to edit not found" });
    await handleUpdate(fake, press(`set:t:sales:${owner.userId}`, "7901"));
    expect(fake.edited).toHaveLength(0);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].text).toContain("Настройки отчётов");
  });

  it("/report учитывает выбранные блоки", async () => {
    await runDay(owner);
    await link(owner.tenantId, owner.userId, 8001);
    const fake = new FakeTelegram();
    await handleUpdate(fake, press(`set:t:sales:${owner.userId}`, "8001"));
    await handleUpdate(fake, press(`set:t:low_stock:${owner.userId}`, "8001"));
    await handleUpdate(fake, press(`set:t:top_products:${owner.userId}`, "8001"));
    await handleUpdate(fake, msg("/report", "8001"));
    const report = fake.sent[fake.sent.length - 1].text;
    expect(report).toContain("Наличные");
    expect(report).not.toContain("Выручка");
    expect(report).not.toContain("Молоко");
  });

  it("кнопка «Настройки» есть в меню и открывает экран", async () => {
    await link(owner.tenantId, owner.userId, 8101);
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/start", "8101"));
    expect(buttonData(fake.sent[0].buttons)).toContain("cmd:settings");
    await handleUpdate(fake, press("cmd:settings", "8101"));
    expect(fake.edited[0].text).toContain("Настройки отчётов");
  });
});

describe("мгновенные уведомления (этап 4)", () => {
  const ALL = ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"];
  const msg = (text: string, chatId: string): TelegramUpdate => ({ updateId: 1, chatId, chatType: "private", text });
  const press = (data: string, chatId: string): TelegramUpdate => ({ updateId: 1, chatId, chatType: "private", text: null, callback: { id: "cb", data, messageId: 77 } });
  const kinds = async () => (await db.query("SELECT kind FROM daily_reports ORDER BY created_at")).rows.map((r) => r.kind as string);
  const eventTypes = async (userId: string) => (await db.query("SELECT event_types FROM notification_recipients WHERE user_id = $1", [userId])).rows[0].event_types as string[];
  const textsTo = (fake: FakeTelegram, chatId: string) => fake.sent.filter((s) => s.chatId === chatId).map((s) => s.text);

  // Продажа 2 шт и данные для возврата одной штуки.
  async function saleForRefund() {
    const milk = await createProduct(owner.cookie, "Молоко");
    await receive(owner.cookie, milk, "20");
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, milk, "2", "CASH");
    const saleId = (await db.query("SELECT id FROM sales LIMIT 1")).rows[0].id as string;
    const items = await (await refundsGet(req("GET", `/api/v1/sales/${saleId}/refunds`, owner.cookie), { params: Promise.resolve({ id: saleId }) })).json();
    const body = { clientUuid: randomUUID(), shiftId, reason: "Brak", items: [{ saleItemId: items.items[0].saleItemId, qty: "1" }], payments: [{ method: "CASH", amount: "15000.00" }] };
    const refund = () => refundsPost(req("POST", `/api/v1/sales/${saleId}/refunds`, owner.cookie, body), { params: Promise.resolve({ id: saleId }) });
    return { refund };
  }

  beforeEach(() => {
    resetBotState();
  });

  it("возврат: получает владелец с включённым видом; администратор с выключенным и кладовщик — нет", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 9001, true, "SHIFT_CLOSE", false, ["refund"]);
    await link(owner.tenantId, admin.userId, 9002, true, "SHIFT_CLOSE", false, []);
    await link(owner.tenantId, keeper.userId, 9003, true, "SHIFT_CLOSE", false, ALL);
    const { refund } = await saleForRefund();
    expect((await refund()).status).toBe(201);
    expect(await kinds()).toEqual(["EVENT"]);
    expect((await outbox()).map((o) => o.role)).toEqual(["OWNER"]);

    const fake = new FakeTelegram();
    expect(await dispatchDue(fake)).toMatchObject({ claimed: 1, sent: 1 });
    const text = textsTo(fake, "9001")[0];
    expect(text).toContain("Возврат №1 (чек №1) · Магазин Барака");
    expect(text).toContain(`Сумма: 15${NBSP}000${NBSP}сум`);
    expect(text).toContain("Кассир: Owner");
    expect(text).toContain("Причина: Brak");
    expect(textsTo(fake, "9002")).toEqual([]);
    expect(textsTo(fake, "9003")).toEqual([]);
  });

  it("повтор того же возврата (тот же clientUuid) второго сообщения не создаёт", async () => {
    await link(owner.tenantId, owner.userId, 9011, true, "SHIFT_CLOSE", false, ["refund"]);
    const { refund } = await saleForRefund();
    await refund();
    await refund();
    expect(await outbox()).toHaveLength(1);
  });

  it("открытие смены: кто и с какой суммой; кладовщик такого не получает", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 9021, true, "SHIFT_CLOSE", false, ["shift_open"]);
    await link(owner.tenantId, keeper.userId, 9022, true, "SHIFT_CLOSE", false, ALL);
    await openShift(owner.cookie);
    expect((await outbox()).map((o) => o.role)).toEqual(["OWNER"]);
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    const text = textsTo(fake, "9021")[0];
    expect(text).toContain("Смена открыта · Магазин Барака");
    expect(text).toContain("Кассир: Owner");
    expect(text).toContain(`В кассе: 0${NBSP}сум`);
    expect(textsTo(fake, "9022")).toEqual([]);
  });

  it("остатки: «заканчивается» и «закончился» по разу на переход через порог; товар без минимума не отслеживается", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 9031, true, "SHIFT_CLOSE", false, ["low_stock"]);
    await link(owner.tenantId, keeper.userId, 9032, true, "SHIFT_CLOSE", false, ["low_stock"]);
    const milk = await createProduct(owner.cookie, "Молоко", "5");
    const bread = await createProduct(owner.cookie, "Хлеб", "0");
    await receive(owner.cookie, milk, "6");
    await receive(owner.cookie, bread, "2");
    const shiftId = await openShift(owner.cookie);
    await sell(owner.cookie, shiftId, milk, "2", "CASH"); // 6 → 4: ниже минимума
    expect(await outbox()).toHaveLength(2);
    await sell(owner.cookie, shiftId, milk, "1", "CASH"); // 4 → 3: уже ниже, нового сообщения нет
    await sell(owner.cookie, shiftId, milk, "2", "CASH"); // 3 → 1
    expect(await outbox()).toHaveLength(2);
    await sell(owner.cookie, shiftId, milk, "1", "CASH"); // 1 → 0: закончился
    await sell(owner.cookie, shiftId, bread, "1", "CASH"); // без минимума — ничего
    await sell(owner.cookie, shiftId, bread, "1", "CASH");
    expect(await outbox()).toHaveLength(4);

    const fake = new FakeTelegram();
    await dispatchDue(fake);
    for (const chat of ["9031", "9032"]) {
      const texts = textsTo(fake, chat);
      expect(texts).toHaveLength(2);
      expect(texts.some((t) => t.includes("Товар заканчивается") && t.includes("Молоко: осталось 4 шт (минимум 5)"))).toBe(true);
      expect(texts.some((t) => t.includes("Товар закончился") && t.includes("Молоко: осталось 0 шт (минимум 5)"))).toBe(true);
    }
  });

  it("смена цены: прежняя и новая цена и кто изменил; без смены цены сообщения нет", async () => {
    await link(owner.tenantId, owner.userId, 9041, true, "SHIFT_CLOSE", false, ["price_change"]);
    const milk = await createProduct(owner.cookie, "Молоко");
    const patch = (body: unknown) => productPatch(req("PATCH", `/api/v1/products/${milk}`, owner.cookie, body), { params: Promise.resolve({ id: milk }) });
    expect((await patch({ name: "Молоко 1 л" })).status).toBe(200);
    expect(await outbox()).toHaveLength(0);
    expect((await patch({ salePrice: "18000" })).status).toBe(200);
    expect(await outbox()).toHaveLength(1);
    const fake = new FakeTelegram();
    await dispatchDue(fake);
    const text = textsTo(fake, "9041")[0];
    expect(text).toContain("Изменена цена · Магазин Барака");
    expect(text).toContain(`Молоко 1 л: 15${NBSP}000${NBSP}сум → 18${NBSP}000${NBSP}сум`);
    expect(text).toContain("Кто изменил: Owner");
  });

  it("по умолчанию у нового получателя включены все четыре вида", async () => {
    await db.query("INSERT INTO notification_recipients (tenant_id, user_id, chat_id, updated_at) VALUES ($1, $2, 9051, now())", [owner.tenantId, owner.userId]);
    expect((await eventTypes(owner.userId)).sort()).toEqual([...ALL].sort());
  });

  it("настройки в боте: строка «Мгновенные», кнопки по роли и переключение вида", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, owner.userId, 9061, true, "SHIFT_CLOSE", false, ALL);
    await link(owner.tenantId, keeper.userId, 9062, true, "SHIFT_CLOSE", false, ["low_stock"]);
    const fake = new FakeTelegram();
    await handleUpdate(fake, msg("/settings", "9061"));
    expect(fake.sent[0].text).toContain("Мгновенные: Возвраты, Открытие смены, Остатки, Смена цены");
    expect((fake.sent[0].buttons ?? []).flat().map((b) => b.data)).toEqual(expect.arrayContaining(ALL.map((e) => `set:e:${e}:${owner.userId}`)));

    await handleUpdate(fake, press(`set:e:refund:${owner.userId}`, "9061"));
    expect(await eventTypes(owner.userId)).toEqual(["shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"]);
    expect(fake.edited[fake.edited.length - 1].text).toContain("Мгновенные: Открытие смены, Остатки, Смена цены");
    await handleUpdate(fake, press(`set:e:refund:${owner.userId}`, "9061"));
    expect(await eventTypes(owner.userId)).toEqual(ALL);

    // Кладовщик видит и меняет только остатки; чужой вид кнопкой не включить.
    await handleUpdate(fake, msg("/settings", "9062"));
    const keeperScreen = fake.sent[fake.sent.length - 1];
    expect(keeperScreen.text).toContain("Мгновенные: Остатки");
    expect((keeperScreen.buttons ?? []).flat().map((b) => b.data).filter((d) => d?.startsWith("set:e:"))).toEqual([`set:e:low_stock:${keeper.userId}`]);
    await handleUpdate(fake, press(`set:e:refund:${keeper.userId}`, "9062"));
    expect(await eventTypes(keeper.userId)).toEqual(["low_stock"]);
    await handleUpdate(fake, press(`set:e:low_stock:${keeper.userId}`, "9062"));
    expect(await eventTypes(keeper.userId)).toEqual([]);
  });

  it("узбекский текст и роли: кладовщику возврат не показывается, администратору показывается", () => {
    const snap: EventSnapshot = { version: 1, event: "refund", storeName: "Барака", at: "2026-11-08T05:30:00.000Z", number: 3, saleNumber: 7, total: "15000.00", reason: "Brak", cashier: "Ali" };
    expect(renderEvent({ snapshot: snap, role: "STOREKEEPER", locale: "ru" })).toBeNull();
    expect(renderEvent({ snapshot: snap, role: "CASHIER", locale: "ru" })).toBeNull();
    const uz = renderEvent({ snapshot: snap, role: "ADMIN", locale: "uz-Latn" })!;
    expect(uz).toContain("Qaytarish №3 (chek №7) · Барака");
    expect(uz).toContain("Kassir: Ali");
    expect(uz).toContain("10:30"); // 05:30 UTC = 10:30 по Ташкенту
    const stock: EventSnapshot = { version: 1, event: "low_stock", storeName: "Барака", at: snap.at, level: "out", name: "Sut", unitCode: "pcs", qty: "0.000", minStock: "5.000" };
    expect(renderEvent({ snapshot: stock, role: "STOREKEEPER", locale: "uz-Latn" })).toContain("Tovar tugadi");
  });

  it("выбор видов: по роли, без повторов и неизвестных; пустой выбор допустим", () => {
    expect(allowedEventsForRole("OWNER")).toEqual(ALL);
    expect(allowedEventsForRole("STOREKEEPER")).toEqual(["low_stock"]);
    expect(allowedEventsForRole("CASHIER")).toEqual([]);
    expect(normalizeEvents(["price_change", "refund", "x"], "ADMIN")).toEqual(["refund", "price_change"]);
    expect(normalizeEvents(["refund"], "STOREKEEPER")).toEqual([]);
    expect(toggleEvent(["refund"], "refund", "OWNER")).toEqual([]);
    expect(toggleEvent([], "low_stock", "OWNER")).toEqual(["low_stock"]);
    expect(toggleEvent(["low_stock"], "refund", "STOREKEEPER")).toEqual(["low_stock"]);
  });

  it("каждый ключ мгновенных уведомлений есть в обоих языках", () => {
    for (const locale of LOCALES) {
      for (const key of ["event.refund", "event.shiftOpen", "event.lowStock.low", "event.lowStock.out", "event.price", "set.events", "set.events.none"] as NotifyKey[]) {
        expect(notifyMessages[locale][key]).toBeTruthy();
      }
    }
  });
});

describe("страница подключения и переключатели (этап 5)", () => {
  const ALL = ["refund", "shift_open", "low_stock", "price_change", "manual_price", "stocktake", "write_off"];
  const patch = (cookie: string, userId: string, body: unknown) =>
    recipientPatch(req("PATCH", `/api/v1/notifications/recipients/${userId}`, cookie, body), { params: Promise.resolve({ userId }) });
  const myState = async (cookie: string) => (await (await call(stateGet, "GET", "/api/v1/notifications", cookie)).json()).me;

  it("ссылка подключения действует 48 часов и одноразовая; в базе срок тот же", async () => {
    const res = await call(linkPost, "POST", "/api/v1/notifications/telegram/link", owner.cookie);
    expect(res.status).toBe(201);
    const { url, expiresAt } = await res.json();
    expect(url).toMatch(/^https:\/\/t\.me\/StoreGoTestBot\?start=[\w-]+$/);
    const left = new Date(expiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(48 * 3600_000 - 60_000);
    expect(left).toBeLessThanOrEqual(48 * 3600_000);
    const row = (await db.query("SELECT expires_at FROM telegram_link_codes WHERE user_id = $1 AND used_at IS NULL", [owner.userId])).rows;
    expect(row).toHaveLength(1);
    expect(Math.abs(new Date(row[0].expires_at).getTime() - new Date(expiresAt).getTime())).toBeLessThan(1000);
    // Новая ссылка отменяет прежнюю.
    await call(linkPost, "POST", "/api/v1/notifications/telegram/link", owner.cookie);
    expect((await db.query("SELECT 1 FROM telegram_link_codes WHERE user_id = $1 AND used_at IS NULL", [owner.userId])).rows).toHaveLength(1);
  });

  it("опрос статуса: страница видит, что Telegram подключился, после перехода по ссылке в боте", async () => {
    const { url } = await (await call(linkPost, "POST", "/api/v1/notifications/telegram/link", owner.cookie)).json();
    expect((await myState(owner.cookie)).linked).toBe(false);
    const code = url.split("start=")[1];
    const fake = new FakeTelegram();
    await handleUpdate(fake, { updateId: 1, chatId: "9101", chatType: "private", text: `/start ${code}` });
    expect(fake.sent[0].text).toContain("Готово");
    expect((await myState(owner.cookie)).linked).toBe(true);
  });

  it("мгновенные виды через API: по умолчанию все, выбор сохраняется, пустой выбор допустим, неизвестный вид отклоняется", async () => {
    expect((await myState(owner.cookie)).settings.events).toEqual(ALL);
    const res = await patch(owner.cookie, owner.userId, { settings: { events: ["low_stock", "refund"] } });
    expect(res.status).toBe(200);
    expect((await res.json()).settings.events).toEqual(["refund", "low_stock"]);
    expect((await db.query("SELECT event_types FROM notification_recipients WHERE user_id = $1", [owner.userId])).rows[0].event_types).toEqual(["refund", "low_stock"]);
    expect((await (await patch(owner.cookie, owner.userId, { settings: { events: [] } })).json()).settings.events).toEqual([]);
    // Другие настройки мгновенные виды не трогают.
    expect((await (await patch(owner.cookie, owner.userId, { settings: { minutes: 600 } })).json()).settings.events).toEqual([]);
    expect((await patch(owner.cookie, owner.userId, { settings: { events: ["zzz"] } })).status).toBe(422);
  });

  it("кладовщик с разрешением: из мгновенных видов остаются только остатки; утренняя закупка включается и выключается", async () => {
    const keeper = await makeUser(owner.tenantId, "STOREKEEPER");
    await link(owner.tenantId, keeper.userId, 9111, true, "SHIFT_CLOSE", true, ALL);
    const res = await patch(keeper.cookie, keeper.userId, { settings: { events: ["refund", "price_change", "low_stock"] } });
    expect(res.status).toBe(200);
    expect((await res.json()).settings.events).toEqual(["low_stock"]);
    expect((await myState(keeper.cookie)).settings.events).toEqual(["low_stock"]);
    expect((await (await patch(keeper.cookie, keeper.userId, { settings: { morning: false } })).json()).settings.morning).toBe(false);
  });

  it("настройки чужого сотрудника владелец не меняет (мгновенные виды тоже)", async () => {
    const admin = await makeUser(owner.tenantId, "ADMIN");
    await link(owner.tenantId, admin.userId, 9121, true, "SHIFT_CLOSE", false, ALL);
    expect((await patch(owner.cookie, admin.userId, { settings: { events: [] } })).status).toBe(403);
    expect((await db.query("SELECT event_types FROM notification_recipients WHERE user_id = $1", [admin.userId])).rows[0].event_types).toEqual(ALL);
  });

  it("тексты страницы подключения есть на обоих языках; срок ссылки в подсказках — 48 часов", () => {
    for (const locale of LOCALES) {
      for (const key of ["settings.qrAlt", "settings.linkCopy", "settings.linkCopied", "settings.waiting", "settings.linkedNow", "settings.events.title", "settings.events.note", "settings.linkOpen", "bot.connect"] as NotifyKey[]) {
        expect(notifyMessages[locale][key]).toBeTruthy();
      }
    }
    expect(notifyMessages.ru["settings.linkOpen"]).toContain("48 часов");
    expect(notifyMessages["uz-Latn"]["settings.linkOpen"]).toContain("48 soat");
    expect(notifyMessages.ru["bot.connect"]).toContain("48 часов");
  });
});
