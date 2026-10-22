import { Client } from "pg";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { prisma } from "@/lib/db";
import { registrationOpen } from "@/lib/registration";
import { sessionCookieSecure, sessionSetCookie } from "@/lib/session-cookie";
import { createOwner } from "../scripts/lib/owner";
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

describe("проверка живости", () => {
  it("GET /api/health: 200 и только статус", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
