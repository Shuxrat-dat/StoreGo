import { Client } from "pg";
import { POST as loginPost } from "@/app/api/v1/auth/login/route";
import { GET as meGet } from "@/app/api/v1/auth/me/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { DELETE as staffDelete, PATCH as staffPatch } from "@/app/api/v1/users/[id]/route";
import { GET as staffGet, POST as staffPost } from "@/app/api/v1/users/route";
import { prisma } from "@/lib/db";
import { staffMessages } from "@/lib/i18n/staff-messages";
import { hashToken } from "@/modules/auth/service";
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
  // Эти тесты проверяют права ролей, а не тарифы: PRO без лимита сотрудников (лимиты — tests/plans.test.ts).
  await db.query("UPDATE tenants SET plan = 'PRO' WHERE id = $1", [user.tenantId]);
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string, id: user.id as string };
}

// Администратор для теста (создаётся напрямую в БД, как в других тестах).
async function seededAdmin(tenantId: string) {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', 'Admin', 'ADMIN'::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `admin-${tenantId.slice(0, 6)}@example.com`],
  );
  const token = `token-admin-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [
    rows[0].id,
    tenantId,
    hashToken(token),
  ]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

const create = (cookie: string, body: Record<string, unknown>) => call(staffPost, "POST", "/api/v1/users", cookie, body);
const patch = (cookie: string, id: string, body: Record<string, unknown>) =>
  staffPatch(req("PATCH", `/api/v1/users/${id}`, cookie, body), { params: Promise.resolve({ id }) });
const remove = (cookie: string, id: string) =>
  staffDelete(req("DELETE", `/api/v1/users/${id}`, cookie), { params: Promise.resolve({ id }) });
const signIn = (login: string, password: string) => call(loginPost, "POST", "/api/v1/auth/login", undefined, { login, password });
const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];
const newStaff = (over: Record<string, unknown> = {}) => ({
  fullName: "Cashier One",
  login: "cashier1@example.com",
  password: "cashier-pass-1",
  role: "CASHIER",
  ...over,
});

let owner: { cookie: string; tenantId: string; id: string };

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

describe("создание сотрудника", () => {
  it("владелец создаёт кассира; пароль хэшируется argon2id и не возвращается", async () => {
    const res = await create(owner.cookie, newStaff());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ fullName: "Cashier One", login: "cashier1@example.com", role: "CASHIER", isActive: true, self: false, manageable: true });
    expect(JSON.stringify(body)).not.toMatch(/password|hash|argon/i);
    const { rows } = await db.query("SELECT password_hash FROM users WHERE login = 'cashier1@example.com'");
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].password_hash).not.toContain("cashier-pass-1");
  });

  it("логин нормализуется, телефон приводится к +998…", async () => {
    const res = await create(owner.cookie, newStaff({ login: "  Cashier2@Example.COM " }));
    expect((await res.json()).login).toBe("cashier2@example.com");
    const bad = await create(owner.cookie, newStaff({ login: "90 123-45-67", fullName: "Bad" }));
    expect(bad.status).toBe(422);
    const ok = await create(owner.cookie, newStaff({ login: "+998 90 123 45 67", fullName: "Phone" }));
    expect((await ok.json()).login).toBe("+998901234567");
  });

  it("проверки данных: короткий пароль, плохой логин, пустое имя, роль владельца", async () => {
    expect((await create(owner.cookie, newStaff({ password: "short" }))).status).toBe(422);
    expect((await create(owner.cookie, newStaff({ login: "not-a-login" }))).status).toBe(422);
    expect((await create(owner.cookie, newStaff({ fullName: "  " }))).status).toBe(422);
    expect((await create(owner.cookie, newStaff({ role: "OWNER" }))).status).toBe(422);
  });

  it("занятый логин — 409, в том числе принадлежащий другому магазину", async () => {
    expect((await create(owner.cookie, newStaff())).status).toBe(201);
    expect((await create(owner.cookie, newStaff({ fullName: "Dup" }))).status).toBe(409);
    const other = await registerOwner("other@example.com");
    expect((await create(other.cookie, newStaff({ fullName: "Dup 2" }))).status).toBe(409);
  });

  it("созданный сотрудник входит и открывает смену", async () => {
    await create(owner.cookie, newStaff());
    const res = await signIn("cashier1@example.com", "cashier-pass-1");
    expect(res.status).toBe(200);
    const cookie = cookieOf(res);
    expect((await call(meGet, "GET", "/api/v1/auth/me", cookie)).status).toBe(200);
    const regs = await (await call(registersGet, "GET", "/api/v1/registers", cookie)).json();
    const open = await call(openPost, "POST", "/api/v1/shifts/open", cookie, { registerId: regs[0].id, openingCash: "0" });
    expect(open.status).toBe(201);
  });
});

describe("права по матрице", () => {
  it("администратор создаёт только кассира и кладовщика", async () => {
    const admin = await seededAdmin(owner.tenantId);
    expect((await create(admin.cookie, newStaff())).status).toBe(201);
    expect((await create(admin.cookie, newStaff({ login: "k@example.com", role: "STOREKEEPER" }))).status).toBe(201);
    expect((await create(admin.cookie, newStaff({ login: "a2@example.com", role: "ADMIN" }))).status).toBe(403);
  });

  it("кассир и кладовщик не управляют сотрудниками (403), без входа — 401", async () => {
    await create(owner.cookie, newStaff());
    await create(owner.cookie, newStaff({ login: "keeper@example.com", role: "STOREKEEPER", fullName: "Keeper" }));
    for (const login of ["cashier1@example.com", "keeper@example.com"]) {
      const cookie = cookieOf(await signIn(login, "cashier-pass-1"));
      expect((await call(staffGet, "GET", "/api/v1/users", cookie)).status).toBe(403);
      expect((await create(cookie, newStaff({ login: `x-${login}`, fullName: "X" }))).status).toBe(403);
    }
    expect((await call(staffGet, "GET", "/api/v1/users")).status).toBe(401);
  });

  it("список: владелец видит всех, администратор — только кассиров и кладовщиков", async () => {
    const admin = await seededAdmin(owner.tenantId);
    await create(owner.cookie, newStaff());
    const ownerList = (await (await call(staffGet, "GET", "/api/v1/users", owner.cookie)).json()).items;
    expect(ownerList.map((r: { role: string }) => r.role).sort()).toEqual(["ADMIN", "CASHIER", "OWNER"]);
    expect(ownerList.find((r: { role: string }) => r.role === "OWNER")).toMatchObject({ self: true, manageable: false });
    const adminList = (await (await call(staffGet, "GET", "/api/v1/users", admin.cookie)).json()).items;
    expect(adminList.map((r: { role: string }) => r.role)).toEqual(["CASHIER"]);
  });

  it("изоляция: чужого сотрудника не видно и не изменить (404)", async () => {
    const other = await registerOwner("other@example.com");
    const created = await (await create(other.cookie, newStaff({ login: "theirs@example.com" }))).json();
    const list = (await (await call(staffGet, "GET", "/api/v1/users", owner.cookie)).json()).items;
    expect(list.some((r: { id: string }) => r.id === created.id)).toBe(false);
    expect((await patch(owner.cookie, created.id, { fullName: "Hack" })).status).toBe(404);
    expect((await remove(owner.cookie, created.id)).status).toBe(404);
  });
});

describe("изменение сотрудника", () => {
  it("отключённый не входит, его открытая сессия перестаёт работать; включить обратно можно", async () => {
    const created = await (await create(owner.cookie, newStaff())).json();
    const cookie = cookieOf(await signIn("cashier1@example.com", "cashier-pass-1"));
    expect((await call(meGet, "GET", "/api/v1/auth/me", cookie)).status).toBe(200);
    expect((await remove(owner.cookie, created.id)).status).toBe(200);
    expect((await call(meGet, "GET", "/api/v1/auth/me", cookie)).status).toBe(401);
    expect((await signIn("cashier1@example.com", "cashier-pass-1")).status).toBe(401);
    expect((await patch(owner.cookie, created.id, { isActive: true })).status).toBe(200);
    expect((await signIn("cashier1@example.com", "cashier-pass-1")).status).toBe(200);
  });

  it("сброс пароля: новый работает, старый нет, прежние сессии закрыты", async () => {
    const created = await (await create(owner.cookie, newStaff())).json();
    const cookie = cookieOf(await signIn("cashier1@example.com", "cashier-pass-1"));
    expect((await patch(owner.cookie, created.id, { password: "short" })).status).toBe(422);
    expect((await patch(owner.cookie, created.id, { password: "brand-new-pass-2" })).status).toBe(200);
    expect((await call(meGet, "GET", "/api/v1/auth/me", cookie)).status).toBe(401);
    expect((await signIn("cashier1@example.com", "cashier-pass-1")).status).toBe(401);
    expect((await signIn("cashier1@example.com", "brand-new-pass-2")).status).toBe(200);
  });

  it("роль меняет только владелец; администратор — 403; пустое изменение — 422", async () => {
    const admin = await seededAdmin(owner.tenantId);
    const created = await (await create(owner.cookie, newStaff())).json();
    expect((await patch(admin.cookie, created.id, { role: "STOREKEEPER" })).status).toBe(403);
    expect((await patch(owner.cookie, created.id, { role: "STOREKEEPER" })).status).toBe(200);
    expect((await patch(owner.cookie, created.id, {})).status).toBe(422);
    expect((await patch(admin.cookie, created.id, { fullName: "Renamed" })).status).toBe(200);
  });

  it("себя и владельца изменить нельзя", async () => {
    const admin = await seededAdmin(owner.tenantId);
    expect((await remove(owner.cookie, owner.id)).status).toBe(403);
    expect((await patch(admin.cookie, owner.id, { isActive: false })).status).toBe(403);
    expect((await patch(admin.cookie, admin.id, { isActive: false })).status).toBe(403);
  });
});

describe("словарь сотрудников", () => {
  it("ru и uz-Latn: одинаковые ключи и подстановки", () => {
    const ru = staffMessages.ru as Record<string, string>;
    const uz = staffMessages["uz-Latn"] as Record<string, string>;
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(ru)) expect(vars(uz[key])).toEqual(vars(ru[key]));
  });
});
