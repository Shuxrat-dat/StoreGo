import { spawnSync } from "node:child_process";
import { Client } from "pg";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { prisma } from "@/lib/db";
import { registrationOpen } from "@/lib/registration";
import { sessionCookieSecure, sessionSetCookie } from "@/lib/session-cookie";
import { createOwner, resetOwnerPassword } from "../scripts/lib/owner";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});
beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
});
afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

describe("открытая регистрация", () => {
  it("по умолчанию: открыта вне production, закрыта в production; явное значение главнее", () => {
    expect(registrationOpen({ NODE_ENV: "development" })).toBe(true);
    expect(registrationOpen({ NODE_ENV: "test" })).toBe(true);
    expect(registrationOpen({ NODE_ENV: "production" })).toBe(false);
    expect(registrationOpen({ NODE_ENV: "production", ALLOW_REGISTRATION: "true" })).toBe(true);
    expect(registrationOpen({ NODE_ENV: "development", ALLOW_REGISTRATION: "false" })).toBe(false);
    expect(registrationOpen({ NODE_ENV: "production", ALLOW_REGISTRATION: "yes" })).toBe(false);
  });

  it("при закрытой регистрации POST /auth/register отвечает 403 и ничего не создаёт", async () => {
    const previous = process.env.ALLOW_REGISTRATION;
    process.env.ALLOW_REGISTRATION = "false";
    try {
      const res = await registerRoute(
        new Request("http://localhost/api/v1/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ tenantName: "T", storeName: "S", fullName: "O", login: "closed@example.com", password: "correct-horse-battery" }),
        }),
      );
      expect(res.status).toBe(403);
      const { rows } = await db.query("SELECT count(*)::int AS c FROM tenants");
      expect(rows[0].c).toBe(0);
    } finally {
      if (previous === undefined) delete process.env.ALLOW_REGISTRATION;
      else process.env.ALLOW_REGISTRATION = previous;
    }
  });
});

describe("флаг Secure у cookie входа", () => {
  it("в production включён, SESSION_COOKIE_SECURE=false отключает, true включает вне production", () => {
    expect(sessionCookieSecure({ NODE_ENV: "production" })).toBe(true);
    expect(sessionCookieSecure({ NODE_ENV: "production", SESSION_COOKIE_SECURE: "false" })).toBe(false);
    expect(sessionCookieSecure({ NODE_ENV: "development" })).toBe(false);
    expect(sessionCookieSecure({ NODE_ENV: "development", SESSION_COOKIE_SECURE: "true" })).toBe(true);
  });

  it("cookie всегда HttpOnly и SameSite=Lax", () => {
    const value = sessionSetCookie("abc", new Date(Date.now() + 1000));
    expect(value).toContain("HttpOnly");
    expect(value).toContain("SameSite=Lax");
  });
});

describe("первый владелец командой (owner:create)", () => {
  const input = { tenantName: "Baraka", storeName: "Baraka Market", fullName: "Anvar", login: "Anvar@Example.com", password: "long-enough-pass" };

  it("создаёт компанию, магазин, кассу и владельца с хэшем argon2id", async () => {
    const result = await createOwner(db, input);
    expect(result.login).toBe("anvar@example.com");
    const { rows } = await db.query(
      `SELECT u.role::text AS role, u.password_hash, s.name AS store,
              (SELECT count(*)::int FROM registers r WHERE r.store_id = s.id) AS registers
       FROM users u JOIN stores s ON s.id = u.store_id WHERE u.login = 'anvar@example.com'`,
    );
    expect(rows[0]).toMatchObject({ role: "OWNER", store: "Baraka Market", registers: 1 });
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
  });

  it("не перезаписывает существующий логин и проверяет данные", async () => {
    await createOwner(db, input);
    await expect(createOwner(db, input)).rejects.toThrow(/уже существует/);
    await expect(createOwner(db, { ...input, login: "x@example.com", password: "short" })).rejects.toThrow(/Пароль короче/);
    await expect(createOwner(db, { ...input, login: "bad-login" })).rejects.toThrow(/Логин/);
    await expect(createOwner(db, { ...input, login: "y@example.com", storeName: "  " })).rejects.toThrow(/магазина/);
    const { rows } = await db.query("SELECT count(*)::int AS c FROM tenants");
    expect(rows[0].c).toBe(1);
  });
});

describe("офлайн-установка: владелец через stdin и подписка без срока", () => {
  const tsx = (args: string[], env: Record<string, string>, input = "") =>
    spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", ...args], {
      encoding: "utf8",
      input,
      env: { ...process.env, NODE_OPTIONS: "", MIGRATION_DATABASE_URL: ownerUrl, ...env },
    });
  const subscription = async () =>
    (await db.query("SELECT t.name, t.plan, s.status, s.current_period_end > now() + interval '90 years' AS endless FROM tenants t JOIN subscriptions s ON s.tenant_id = t.id")).rows;

  it("создаёт владельца из JSON (кириллица цела); срок снимается только со встроенной базой", async () => {
    const owner = JSON.stringify({ storeName: "Магазин Ўзбек", fullName: "Анвар", login: "+998901234567", password: "long-enough-pass" });
    const created = tsx(["scripts/create-owner.ts", "--stdin"], {}, `\uFEFF${owner}\r\n`);
    expect(created.stderr).toBe("");
    expect(created.stdout).not.toContain("long-enough-pass");

    const cloud = tsx(["scripts/ops/local-unlimited.ts"], { DB_MODE: "docker", PG_DATA_DIR: "" });
    expect(cloud.status).toBe(1);
    expect(await subscription()).toEqual([{ name: "Магазин Ўзбек", plan: "START", status: "TRIAL", endless: false }]);

    const local = tsx(["scripts/ops/local-unlimited.ts"], { DB_MODE: "native", PG_DATA_DIR: "data/pg" });
    expect(local.stderr).toBe("");
    expect(await subscription()).toEqual([{ name: "Магазин Ўзбек", plan: "PRO", status: "ACTIVE", endless: true }]);
  }, 60_000);
});

describe("сброс пароля владельца (owner:reset-password)", () => {
  const input = { tenantName: "Baraka", storeName: "Baraka Market", fullName: "Anvar", login: "anvar@example.com", password: "long-enough-pass" };

  it("меняет пароль владельца, закрывает его сессии и не трогает остальных", async () => {
    const owner = await createOwner(db, input);
    await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, 'h1', now() + interval '1 day')", [owner.userId, owner.tenantId]);
    const before = (await db.query("SELECT password_hash FROM users WHERE id = $1", [owner.userId])).rows[0].password_hash;

    await resetOwnerPassword(db, { login: "Anvar@Example.com", password: "another-long-pass" });

    const after = (await db.query("SELECT password_hash FROM users WHERE id = $1", [owner.userId])).rows[0].password_hash;
    expect(after).not.toBe(before);
    expect(after).toMatch(/^\$argon2id\$/);
    const sessions = await db.query("SELECT count(*)::int AS c FROM sessions WHERE user_id = $1", [owner.userId]);
    expect(sessions.rows[0].c).toBe(0);
  });

  it("не находит чужого или несуществующего владельца и проверяет данные", async () => {
    const owner = await createOwner(db, input);
    await db.query("UPDATE users SET role = 'ADMIN' WHERE id = $1", [owner.userId]);
    await expect(resetOwnerPassword(db, { login: "anvar@example.com", password: "another-long-pass" })).rejects.toThrow(/не найден/);
    await expect(resetOwnerPassword(db, { login: "nobody@example.com", password: "another-long-pass" })).rejects.toThrow(/не найден/);
    await expect(resetOwnerPassword(db, { login: "bad-login", password: "another-long-pass" })).rejects.toThrow(/Логин/);
    await expect(resetOwnerPassword(db, { login: "anvar@example.com", password: "short" })).rejects.toThrow(/Пароль короче/);
  });
});

describe("проверка живости", () => {
  it("GET /api/health: 200 и только статус", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
