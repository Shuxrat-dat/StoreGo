import { Client } from "pg";
import { GET as meRoute } from "@/app/api/v1/auth/me/route";
import { POST as loginRoute } from "@/app/api/v1/auth/login/route";
import { POST as logoutRoute } from "@/app/api/v1/auth/logout/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

// Владелец схемы: очистка между тестами и проверка содержимого БД.
// getTestUrls() гарантирует, что имя БД оканчивается на `_test`.
const { ownerUrl, dbName } = getTestUrls();
let owner: Client;

const REG = {
  tenantName: "Тест Магазин",
  storeName: "Точка 1",
  fullName: "Иван Иванов",
  login: "Owner@Example.com ",
  password: "correct-horse-battery",
};

function post(route: (r: Request) => Promise<Response>, body: unknown, cookie?: string) {
  return route(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

const get = (cookie?: string) =>
  meRoute(new Request("http://localhost/api/v1/auth/me", { headers: cookie ? { cookie } : {} }));

function sessionCookie(res: Response) {
  const header = res.headers.get("set-cookie")!;
  return header.split(";")[0]; // "session=<token>"
}

async function register() {
  const res = await post(registerRoute, REG);
  expect(res.status).toBe(201);
  return res;
}

beforeAll(async () => {
  owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
});

beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await owner.query(
    "TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await owner.end();
  await prisma.$disconnect();
});

describe("auth", () => {
  it("регистрация создаёт tenant, магазин, владельца и сессию", async () => {
    const res = await register();
    const { user } = await res.json();
    expect(user).toMatchObject({ login: "owner@example.com", role: "OWNER", fullName: REG.fullName });
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(res.headers.get("set-cookie")).toMatch(/SameSite=Lax/i);

    const me = await get(sessionCookie(res));
    expect(me.status).toBe(200);
    const meBody = await me.json();
    expect(meBody.user.id).toBe(user.id);
    expect(meBody.permissions).toContain("users.manage"); // владелец

    const counts = await owner.query(
      "SELECT (SELECT count(*) FROM tenants) t, (SELECT count(*) FROM stores) s, (SELECT count(*) FROM users) u",
    );
    expect(counts.rows[0]).toEqual({ t: "1", s: "1", u: "1" });
  });

  it("повторная регистрация того же логина — 409, транзакция откатывается", async () => {
    await register();
    const res = await post(registerRoute, { ...REG, login: "OWNER@example.com" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("CONFLICT");
    const { rows } = await owner.query("SELECT count(*) c FROM tenants");
    expect(rows[0].c).toBe("1");
  });

  it("успешный вход, телефон нормализуется", async () => {
    await post(registerRoute, { ...REG, login: "+998 90 123-45-67" });
    const res = await post(loginRoute, { login: "998901234567", password: REG.password });
    expect(res.status).toBe(200);
    expect((await res.json()).user.login).toBe("+998901234567");
    expect((await get(sessionCookie(res))).status).toBe(200);
  });

  it("неверный пароль — 401", async () => {
    await register();
    const res = await post(loginRoute, { login: REG.login, password: "wrong-password" });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("неверный логин — такой же ответ, как при неверном пароле", async () => {
    await register();
    const wrongPass = await post(loginRoute, { login: REG.login, password: "wrong-password" });
    const wrongLogin = await post(loginRoute, { login: "nobody@example.com", password: "wrong-password" });
    expect(wrongLogin.status).toBe(wrongPass.status);
    expect(await wrongLogin.json()).toEqual(await wrongPass.json());
  });

  it("после 5 неудачных попыток вход блокируется, даже с верным паролем", async () => {
    await register();
    for (let i = 0; i < 5; i++) {
      const res = await post(loginRoute, { login: REG.login, password: "wrong-password" });
      expect(res.status).toBe(401);
    }
    const locked = await post(loginRoute, { login: REG.login, password: REG.password });
    expect(locked.status).toBe(429);
    expect((await locked.json()).error.code).toBe("RATE_LIMITED");

    // Блокировка действует и на несуществующий логин (не выдаёт, есть ли он).
    for (let i = 0; i < 5; i++) await post(loginRoute, { login: "ghost@example.com", password: "x" });
    expect((await post(loginRoute, { login: "ghost@example.com", password: "x" })).status).toBe(429);

    // По истечении блокировки вход снова возможен.
    await owner.query("UPDATE login_attempts SET locked_until = now() - interval '1 minute'");
    expect((await post(loginRoute, { login: REG.login, password: REG.password })).status).toBe(200);
  });

  it("/me без сессии — 401", async () => {
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
    expect((await get("session=not-a-real-token")).status).toBe(401);
  });

  it("выход инвалидирует сессию", async () => {
    const cookie = sessionCookie(await register());
    expect((await get(cookie)).status).toBe(200);

    const out = await post(logoutRoute, {}, cookie);
    expect(out.status).toBe(204);
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);

    expect((await get(cookie)).status).toBe(401);
    const { rows } = await owner.query("SELECT count(*) c FROM sessions");
    expect(rows[0].c).toBe("0");
  });

  it("просроченная сессия отклоняется", async () => {
    const cookie = sessionCookie(await register());
    await owner.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    expect((await get(cookie)).status).toBe(401);
  });

  it("в БД лежит argon2id-хэш пароля и SHA-256 токена, а не сами значения", async () => {
    const res = await register();
    const token = sessionCookie(res).split("=")[1];

    const { rows: users } = await owner.query("SELECT password_hash FROM users");
    expect(users[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(users[0].password_hash).not.toContain(REG.password);

    const { rows: sessions } = await owner.query("SELECT token_hash FROM sessions");
    expect(sessions[0].token_hash).toBe(hashToken(token));
    expect(sessions[0].token_hash).not.toBe(token);
  });

  it("валидация: короткий пароль и неверный логин — 422", async () => {
    const short = await post(registerRoute, { ...REG, password: "short" });
    expect(short.status).toBe(422);
    const badLogin = await post(registerRoute, { ...REG, login: "not-a-login" });
    expect(badLogin.status).toBe(422);
    expect((await badLogin.json()).error.code).toBe("VALIDATION_ERROR");
  });
});
