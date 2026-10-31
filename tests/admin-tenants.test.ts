import { hash } from "@node-rs/argon2";
import { Client } from "pg";
import { POST as loginPost } from "@/app/api/v1/admin/auth/login/route";
import { PATCH as tenantPatch } from "@/app/api/v1/admin/tenants/[id]/route";
import { GET as tenantsGet } from "@/app/api/v1/admin/tenants/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as customersGet } from "@/app/api/v1/customers/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

const ARGON2ID = 2;
const LOGIN = "tenants-admin@example.test";
const PASSWORD = "correct-horse-battery-12";
const { ownerUrl, dbName } = getTestUrls();
let db: Client;
let passwordHash: string;
let admin: string;

const json = (cookie: string | undefined, method: string, path: string, body?: unknown, origin: string | null = "http://localhost") => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (origin !== null) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  return new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
};

const list = (query = "", cookie: string | undefined = admin) => tenantsGet(json(cookie, "GET", `/api/v1/admin/tenants${query}`));
const setPlan = (id: string, plan: unknown, cookie: string | undefined = admin, origin: string | null = "http://localhost") =>
  tenantPatch(json(cookie, "PATCH", `/api/v1/admin/tenants/${id}`, { plan }, origin), { params: Promise.resolve({ id }) });
const customersStatus = async (cookie: string) => (await customersGet(json(cookie, "GET", "/api/v1/customers"))).status;

async function registerOwner(login: string) {
  const res = await registerRoute(
    new Request("http://localhost/api/v1/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantName: `Org ${login}`, storeName: `Shop ${login}`, fullName: "Owner", login, password: "correct-horse-battery" }),
    }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function addStaff(tenantId: string, count: number) {
  for (let i = 0; i < count; i++) {
    await db.query(
      `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
       VALUES ($1, $2, 'x', 'Staff', 'CASHIER'::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now())`,
      [tenantId, `staff${i}-${tenantId.slice(0, 6)}@example.com`],
    );
  }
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
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  for (const table of ["platform_audit", "platform_sessions", "platform_login_attempts", "platform_admins"]) await db.query(`DELETE FROM ${table}`);
  await db.query("INSERT INTO platform_admins (login, password_hash, full_name, is_active, updated_at) VALUES ($1, $2, 'Tenants Admin', true, now())", [LOGIN, passwordHash]);
  const res = await loginPost(json(undefined, "POST", "/api/v1/admin/auth/login", { login: LOGIN, password: PASSWORD }));
  expect(res.status).toBe(200);
  admin = res.headers.get("set-cookie")!.split(";")[0];
});

describe("магазины в админке: список", () => {
  it("показывает организацию, магазин, владельца, тариф START по умолчанию, число сотрудников и касс", async () => {
    const owner = await registerOwner("alpha@example.com");
    await addStaff(owner.tenantId, 2);
    const data = await (await list()).json();
    expect(data.total).toBe(1);
    expect(data.items[0]).toMatchObject({
      id: owner.tenantId,
      name: "Org alpha@example.com",
      storeName: "Shop alpha@example.com",
      ownerLogin: "alpha@example.com",
      plan: "START",
      staffCount: 3,
      registerCount: 1,
    });
  });

  it("поиск по названию, магазину и логину владельца; знак % ищется как обычный; без входа 401", async () => {
    await registerOwner("alpha@example.com");
    await registerOwner("beta@example.com");
    expect((await (await list("?q=beta")).json()).items.map((t: { ownerLogin: string }) => t.ownerLogin)).toEqual(["beta@example.com"]);
    expect((await (await list("?q=Shop%20alpha")).json()).total).toBe(1);
    expect((await (await list("?q=Org")).json()).total).toBe(2);
    expect((await (await list("?q=%25")).json()).total).toBe(0);
    // Пустая строка — запрос без cookie (undefined подставил бы cookie администратора по умолчанию).
    expect((await list("", "")).status).toBe(401);
  });
});

describe("магазины в админке: смена тарифа", () => {
  it("меняет тариф и пишет в журнал; повтор того же тарифа журнал не засоряет", async () => {
    const owner = await registerOwner("alpha@example.com");
    const res = await setPlan(owner.tenantId, "BUSINESS");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: owner.tenantId, plan: "BUSINESS", previousPlan: "START" });
    expect((await db.query("SELECT plan FROM tenants WHERE id = $1", [owner.tenantId])).rows).toEqual([{ plan: "BUSINESS" }]);
    const audit = await db.query("SELECT action, detail FROM platform_audit WHERE action = 'tenant_plan'");
    expect(audit.rows).toEqual([{ action: "tenant_plan", detail: { tenantId: owner.tenantId, from: "START", to: "BUSINESS" } }]);
    expect((await setPlan(owner.tenantId, "BUSINESS")).status).toBe(200);
    expect((await db.query("SELECT count(*)::int AS n FROM platform_audit WHERE action = 'tenant_plan'")).rows[0].n).toBe(1);
  });

  it("новый тариф сразу открывает функции магазина: клиентская база закрыта на START и открыта на BUSINESS и PRO", async () => {
    const owner = await registerOwner("alpha@example.com");
    expect(await customersStatus(owner.cookie)).toBe(403);
    await setPlan(owner.tenantId, "BUSINESS");
    expect(await customersStatus(owner.cookie)).toBe(200);
    await setPlan(owner.tenantId, "PRO");
    expect(await customersStatus(owner.cookie)).toBe(200);
  });

  it("при понижении созданные сотрудники остаются, а в списке виден их фактический состав", async () => {
    const owner = await registerOwner("alpha@example.com");
    await setPlan(owner.tenantId, "PRO");
    await addStaff(owner.tenantId, 4);
    expect((await setPlan(owner.tenantId, "START")).status).toBe(200);
    const item = (await (await list()).json()).items[0];
    expect(item).toMatchObject({ plan: "START", staffCount: 5 });
    expect((await db.query("SELECT count(*)::int AS n FROM users WHERE tenant_id = $1", [owner.tenantId])).rows[0].n).toBe(5);
  });

  it("неверный тариф и неверный id — 422, неизвестная организация — 404, без входа — 401, без Origin — отказ; чужие данные не меняются", async () => {
    const owner = await registerOwner("alpha@example.com");
    const other = await registerOwner("beta@example.com");
    for (const bad of ["ENTERPRISE", "pro", "", null, 5]) expect((await setPlan(owner.tenantId, bad)).status).toBe(422);
    expect((await setPlan("not-a-uuid", "PRO")).status).toBe(422);
    expect((await setPlan("5b3c3a24-0000-4000-8000-000000000000", "PRO")).status).toBe(404);
    expect((await setPlan(owner.tenantId, "PRO", "")).status).toBe(401);
    expect((await setPlan(owner.tenantId, "PRO", admin, null)).status).toBeGreaterThanOrEqual(400);
    await setPlan(owner.tenantId, "PRO");
    expect((await db.query("SELECT plan FROM tenants WHERE id = $1", [other.tenantId])).rows).toEqual([{ plan: "START" }]);
  });

  it("владелец магазина не может ни читать список, ни менять тариф; функции базы без сессии администратора закрыты", async () => {
    const owner = await registerOwner("alpha@example.com");
    expect((await list("", owner.cookie)).status).toBe(401);
    expect((await setPlan(owner.tenantId, "PRO", owner.cookie)).status).toBe(401);
    expect((await db.query("SELECT plan FROM tenants WHERE id = $1", [owner.tenantId])).rows).toEqual([{ plan: "START" }]);
    await expect(prisma.$queryRawUnsafe(`SELECT * FROM admin_tenants_list('${hashToken("no-session")}', NULL, 10, 0)`)).rejects.toThrow(/ADMIN_UNAUTHENTICATED/);
    await expect(prisma.$queryRawUnsafe(`SELECT * FROM admin_tenant_set_plan('${hashToken("no-session")}', '${owner.tenantId}', 'PRO')`)).rejects.toThrow(/ADMIN_UNAUTHENTICATED/);
  });
});
