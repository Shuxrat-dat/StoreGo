import { hash } from "@node-rs/argon2";
import { Client } from "pg";
import { POST as loginPost } from "@/app/api/v1/admin/auth/login/route";
import { POST as logoutPost } from "@/app/api/v1/admin/auth/logout/route";
import { GET as meGet } from "@/app/api/v1/admin/auth/me/route";
import { PATCH as leadPatch } from "@/app/api/v1/admin/leads/[id]/route";
import { GET as leadsGet } from "@/app/api/v1/admin/leads/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { prisma } from "@/lib/db";
import { getTestUrls } from "./test-env.cjs";

const ARGON2ID = 2;
const LOGIN = "admin-test@example.test";
const PASSWORD = "correct-horse-battery-12";
const { ownerUrl, dbName } = getTestUrls();
let db: Client;
let passwordHash: string;
let seq = 0;

type Opts = { cookie?: string; body?: unknown; origin?: string | null };

function req(method: string, path: string, { cookie, body, origin = "http://localhost" }: Opts = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  if (origin !== null) headers.origin = origin;
  return new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const login = (body: unknown, opts: Opts = {}) => loginPost(req("POST", "/api/v1/admin/auth/login", { ...opts, body }));
const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];
const patch = (id: string, body: unknown, cookie?: string, opts: Opts = {}) =>
  leadPatch(req("PATCH", `/api/v1/admin/leads/${id}`, { cookie, body, ...opts }), { params: Promise.resolve({ id }) });
const list = (query: string, cookie?: string) => leadsGet(req("GET", `/api/v1/admin/leads${query}`, { cookie }));

async function makeAdmin(opts: { login?: string; active?: boolean } = {}) {
  const { rows } = await db.query(
    "INSERT INTO platform_admins (login, password_hash, full_name, is_active, updated_at) VALUES ($1, $2, 'Test Admin', $3, now()) RETURNING id",
    [opts.login ?? LOGIN, passwordHash, opts.active ?? true],
  );
  return rows[0].id as string;
}

async function signIn(): Promise<string> {
  await makeAdmin();
  const res = await login({ login: LOGIN, password: PASSWORD });
  expect(res.status).toBe(200);
  return cookieOf(res);
}

async function insertLead(o: { name?: string; phone?: string; status?: string; storeName?: string; city?: string; createdAt?: string } = {}) {
  seq += 1;
  const phone = o.phone ?? `+99890999${String(seq).padStart(4, "0")}`;
  const { rows } = await db.query(
    `INSERT INTO leads (name, phone, store_name, city, products_range, intent, plan, status, ip_hash, source, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'small', 'demo', 'business', $5, $6, 'admin-test', COALESCE($7::timestamptz, now()), now()) RETURNING id`,
    [o.name ?? `Client ${seq}`, phone, o.storeName ?? `Store ${seq}`, o.city ?? "Tashkent", o.status ?? "NEW", "a".repeat(64), o.createdAt ?? null],
  );
  return rows[0].id as string;
}

beforeAll(async () => {
  expect(dbName.endsWith("_test")).toBe(true);
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
  passwordHash = await hash(PASSWORD, { algorithm: ARGON2ID });
});

afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await db.query("DELETE FROM platform_audit");
  await db.query("DELETE FROM platform_sessions");
  await db.query("DELETE FROM platform_login_attempts");
  await db.query("DELETE FROM leads WHERE source = 'admin-test'");
  await db.query("DELETE FROM platform_admins");
});

describe("вход администратора", () => {
  it("успешный вход: cookie, сессия в БД только хэшем, argon2id, запись в журнале", async () => {
    await makeAdmin();
    const res = await login({ login: " Admin-Test@Example.test ", password: PASSWORD });
    expect(res.status).toBe(200);
    expect((await res.json()).admin).toMatchObject({ login: LOGIN, fullName: "Test Admin" });

    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^admin_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);

    const token = cookieOf(res).split("=")[1];
    const { rows: sessions } = await db.query("SELECT token_hash, expires_at - now() AS ttl FROM platform_sessions");
    expect(sessions).toHaveLength(1);
    expect(sessions[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(sessions[0].token_hash).not.toBe(token);
    expect(sessions[0].ttl.hours).toBeGreaterThanOrEqual(7);

    const { rows: admins } = await db.query("SELECT password_hash FROM platform_admins");
    expect(admins[0].password_hash).toMatch(/^\$argon2id\$/);
    const { rows: audit } = await db.query("SELECT action FROM platform_audit");
    expect(audit.map((a) => a.action)).toEqual(["login"]);
  });

  it("неверный пароль и неверный логин дают одинаковый ответ", async () => {
    await makeAdmin();
    const wrongPass = await login({ login: LOGIN, password: "wrong-password-123" });
    const wrongLogin = await login({ login: "nobody@example.test", password: PASSWORD });
    expect(wrongPass.status).toBe(401);
    expect(wrongLogin.status).toBe(401);
    expect(await wrongPass.json()).toEqual(await wrongLogin.json());
    expect(wrongPass.headers.get("set-cookie")).toBeNull();
  });

  it("блокировка после 5 неудач, даже с верным паролем и для неизвестного логина", async () => {
    await makeAdmin();
    for (let i = 0; i < 5; i++) expect((await login({ login: LOGIN, password: "wrong-password-123" })).status).toBe(401);
    expect((await login({ login: LOGIN, password: PASSWORD })).status).toBe(429);

    for (let i = 0; i < 5; i++) await login({ login: "ghost@example.test", password: "x" });
    expect((await login({ login: "ghost@example.test", password: "x" })).status).toBe(429);
  });

  it("неактивный администратор не входит", async () => {
    await makeAdmin({ active: false });
    expect((await login({ login: LOGIN, password: PASSWORD })).status).toBe(401);
  });

  it("me: без cookie 401, с cookie 200, просроченная сессия 401, выход гасит сессию", async () => {
    expect((await meGet(req("GET", "/api/v1/admin/auth/me"))).status).toBe(401);

    const cookie = await signIn();
    const ok = await meGet(req("GET", "/api/v1/admin/auth/me", { cookie }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).admin.login).toBe(LOGIN);

    await db.query("UPDATE platform_sessions SET expires_at = now() - interval '1 minute'");
    expect((await meGet(req("GET", "/api/v1/admin/auth/me", { cookie }))).status).toBe(401);

    const second = await login({ login: LOGIN, password: PASSWORD });
    const cookie2 = cookieOf(second);
    const out = await logoutPost(req("POST", "/api/v1/admin/auth/logout", { cookie: cookie2 }));
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect((await meGet(req("GET", "/api/v1/admin/auth/me", { cookie: cookie2 }))).status).toBe(401);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM platform_sessions WHERE expires_at > now()");
    expect(rows[0].n).toBe(0);
  });

  it("проверка Origin: без заголовка и с чужим — 403, со своим — проходит", async () => {
    await makeAdmin();
    expect((await login({ login: LOGIN, password: PASSWORD }, { origin: null })).status).toBe(403);
    expect((await login({ login: LOGIN, password: PASSWORD }, { origin: "http://evil.test" })).status).toBe(403);
    expect((await login({ login: LOGIN, password: PASSWORD }, { origin: "http://localhost" })).status).toBe(200);
  });
});

describe("доступ к заявкам", () => {
  it("без сессии 401; cookie магазина и чужое имя cookie не дают доступа", async () => {
    expect((await list("")).status).toBe(401);

    const reg = await registerRoute(
      new Request("http://localhost/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tenantName: "Shop Admin Test",
          storeName: "Store",
          fullName: "Owner",
          login: `owner-${Date.now()}@example.test`,
          password: "correct-horse-battery",
        }),
      }),
    );
    expect(reg.status).toBe(201);
    const shopCookie = reg.headers.get("set-cookie")!.split(";")[0];
    expect((await list("", shopCookie)).status).toBe(401);
    expect((await list("", shopCookie.replace(/^session=/, "admin_session="))).status).toBe(401);
  });

  it("список: порядок, поля без ip_hash, страницы по 20, счётчики по статусам", async () => {
    const cookie = await signIn();
    for (let i = 0; i < 25; i++) {
      await insertLead({ name: `Lead ${String(i).padStart(2, "0")}`, createdAt: new Date(Date.now() - i * 60000).toISOString() });
    }
    await insertLead({ status: "REJECTED" });

    const first = await list("?q=Lead", cookie);
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.items).toHaveLength(20);
    expect(body.total).toBe(25);
    expect(body.items[0].name).toBe("Lead 00");
    expect(Object.keys(body.items[0])).not.toContain("ipHash");
    expect(JSON.stringify(body)).not.toContain("a".repeat(64));
    expect(body.counts.NEW).toBeGreaterThanOrEqual(25);

    const second = await (await list("?q=Lead&page=2", cookie)).json();
    expect(second.items).toHaveLength(5);
  });

  it("фильтр по статусу и поиск: телефон, имя без учёта регистра, магазин, город; % и _ ищутся буквально", async () => {
    const cookie = await signIn();
    await insertLead({ name: "Alisher Karimov", phone: "+998901110001", storeName: "Baraka Market", city: "Samarkand" });
    await insertLead({ name: "100% Fresh", phone: "+998901110002", storeName: "Fresh_Shop", city: "Tashkent", status: "REJECTED" });

    const byName = await (await list("?q=ALISHER", cookie)).json();
    expect(byName.items.map((i: { name: string }) => i.name)).toEqual(["Alisher Karimov"]);
    expect((await (await list("?q=0111000", cookie)).json()).items).toHaveLength(2);
    expect((await (await list("?q=baraka", cookie)).json()).items).toHaveLength(1);
    expect((await (await list("?q=samarkand", cookie)).json()).items).toHaveLength(1);
    expect((await (await list("?q=%25", cookie)).json()).items.map((i: { name: string }) => i.name)).toEqual(["100% Fresh"]);
    expect((await (await list("?q=_", cookie)).json()).items.map((i: { storeName: string }) => i.storeName)).toEqual(["Fresh_Shop"]);
    expect((await (await list("?q=0111000&status=REJECTED", cookie)).json()).items).toHaveLength(1);
    expect((await list("?status=BOGUS", cookie)).status).toBe(422);
  });
});

describe("изменение заявки", () => {
  it("NEW -> IN_PROGRESS: статус, кто и когда обработал, запись в журнале", async () => {
    const cookie = await signIn();
    const id = await insertLead();
    const res = await patch(id, { status: "IN_PROGRESS", note: "перезвонить завтра" }, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id, status: "IN_PROGRESS", adminNote: "перезвонить завтра" });

    const { rows } = await db.query("SELECT handled_by, handled_at FROM leads WHERE id = $1", [id]);
    expect(rows[0].handled_by).not.toBeNull();
    expect(rows[0].handled_at).not.toBeNull();
    const { rows: audit } = await db.query("SELECT action, detail FROM platform_audit WHERE lead_id = $1", [id]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "lead.update", detail: { from: "NEW", to: "IN_PROGRESS", noteChanged: true } });
  });

  it("недопустимые переходы: CONNECTED вручную — 422, REJECTED -> IN_PROGRESS и CONNECTED -> NEW — 409", async () => {
    const cookie = await signIn();
    const fresh = await insertLead();
    expect((await patch(fresh, { status: "CONNECTED" }, cookie)).status).toBe(422);

    const rejected = await insertLead({ status: "REJECTED" });
    const r = await patch(rejected, { status: "IN_PROGRESS" }, cookie);
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe("CONFLICT");

    const connected = await insertLead({ status: "CONNECTED" });
    expect((await patch(connected, { status: "NEW" }, cookie)).status).toBe(409);
    expect((await patch(connected, { note: "ok" }, cookie)).status).toBe(200);
  });

  it("заметка: только заметка, пустое тело и длинная заметка 422, неизвестная и неверная заявка", async () => {
    const cookie = await signIn();
    const id = await insertLead();
    const res = await patch(id, { note: "  только заметка  " }, cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "NEW", adminNote: "только заметка" });

    expect((await patch(id, {}, cookie)).status).toBe(422);
    expect((await patch(id, { note: "x".repeat(2001) }, cookie)).status).toBe(422);
    expect((await patch("00000000-0000-4000-8000-000000000000", { note: "x" }, cookie)).status).toBe(404);
    expect((await patch("not-a-uuid", { note: "x" }, cookie)).status).toBe(422);
  });

  it("без сессии 401, без Origin 403", async () => {
    const cookie = await signIn();
    const id = await insertLead();
    expect((await patch(id, { note: "x" })).status).toBe(401);
    expect((await patch(id, { note: "x" }, cookie, { origin: null })).status).toBe(403);
    expect((await patch(id, { note: "x" }, cookie, { origin: "http://evil.test" })).status).toBe(403);
    const { rows } = await db.query("SELECT admin_note FROM leads WHERE id = $1", [id]);
    expect(rows[0].admin_note).toBe("");
  });

  it("повторное открытие: пока есть другая открытая заявка с тем же телефоном — 409", async () => {
    const cookie = await signIn();
    const phone = "+998901119999";
    const closed = await insertLead({ phone, status: "REJECTED" });
    const open = await insertLead({ phone, status: "NEW" });
    const conflict = await patch(closed, { status: "NEW" }, cookie);
    expect(conflict.status).toBe(409);
    expect(await db.query("SELECT status FROM leads WHERE id = $1", [closed]).then((r) => r.rows[0].status)).toBe("REJECTED");

    expect((await patch(open, { status: "REJECTED" }, cookie)).status).toBe(200);
    expect((await patch(closed, { status: "NEW" }, cookie)).status).toBe(200);
  });

  it("параллельные изменения одной заявки: без ошибок сервера, статус и журнал согласованы", async () => {
    const cookie = await signIn();
    const id = await insertLead();
    const results = await Promise.all([
      patch(id, { status: "IN_PROGRESS" }, cookie),
      patch(id, { status: "REJECTED" }, cookie),
      patch(id, { note: "параллельная заметка" }, cookie),
    ]);
    for (const r of results) expect([200, 409]).toContain(r.status);
    const { rows } = await db.query("SELECT status FROM leads WHERE id = $1", [id]);
    expect(rows[0].status).toBe("REJECTED");
    const { rows: audit } = await db.query("SELECT count(*)::int AS n FROM platform_audit WHERE lead_id = $1", [id]);
    expect(audit[0].n).toBe(results.filter((r) => r.status === 200).length);
  });
});

describe("доступ роли приложения к данным администратора", () => {
  it("pos_app не читает таблицы напрямую и не вызывает внутреннюю проверку; неверный токен отклоняется", async () => {
    for (const table of ["platform_admins", "platform_sessions", "platform_audit", "platform_login_attempts"]) {
      await expect(prisma.$queryRawUnsafe(`SELECT count(*) FROM ${table}`)).rejects.toThrow(/permission denied/i);
    }
    await expect(prisma.$queryRaw`SELECT admin_require('x')`).rejects.toThrow(/permission denied/i);
    await expect(prisma.$queryRaw`SELECT * FROM admin_leads_list('bad-token', NULL, NULL, 20, 0)`).rejects.toThrow(/ADMIN_UNAUTHENTICATED/);
    await expect(prisma.$queryRaw`SELECT * FROM admin_lead_update('bad-token', gen_random_uuid(), 'NEW', NULL)`).rejects.toThrow(/ADMIN_UNAUTHENTICATED/);
  });
});
