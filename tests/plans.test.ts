import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { PATCH as staffPatch } from "@/app/api/v1/users/[id]/route";
import { POST as staffPost } from "@/app/api/v1/users/route";
import { AppError } from "@/lib/errors";
import { shellMessages } from "@/lib/i18n/shell-messages";
import {
  assertFeature,
  assertWithinLimit,
  FEATURE_MIN_PLAN,
  hasFeature,
  limitFor,
  normalizePlan,
  PLAN_LIMITS,
  PLANS,
} from "@/lib/plans";
import { getCurrentUser } from "@/modules/auth/service";
import { getPlanSummary } from "@/modules/tenants/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl } = getTestUrls();
let db: Client;
beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

describe("таблица тарифов", () => {
  it("лимиты: START 2 сотрудника и 1 касса, BUSINESS 5 и 3, PRO без лимита", () => {
    expect(PLAN_LIMITS.START).toEqual({ staff: 2, registers: 1 });
    expect(PLAN_LIMITS.BUSINESS).toEqual({ staff: 5, registers: 3 });
    expect(limitFor("PRO", "staff")).toBeNull();
    expect(limitFor("PRO", "registers")).toBeNull();
  });

  it("функции: клиентская база с BUSINESS, интернет-магазин только в PRO", () => {
    expect(FEATURE_MIN_PLAN).toEqual({ customers: "BUSINESS", storefront: "PRO" });
    expect(PLANS.map((p) => hasFeature(p, "customers"))).toEqual([false, true, true]);
    expect(PLANS.map((p) => hasFeature(p, "storefront"))).toEqual([false, false, true]);
  });

  it("функция старшего тарифа на младшем: 403 с причиной и нужным тарифом", () => {
    expect(() => assertFeature("START", "customers")).toThrow(AppError);
    try {
      assertFeature("BUSINESS", "storefront");
      throw new Error("не должно дойти");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe("FORBIDDEN");
      expect((e as AppError).details).toMatchObject({ reason: "PLAN_FEATURE", requiredPlan: "PRO" });
    }
    expect(() => assertFeature("PRO", "storefront")).not.toThrow();
  });

  it("лимит: пока есть место — можно, на границе — CONFLICT PLAN_LIMIT", () => {
    expect(() => assertWithinLimit("START", "staff", 1)).not.toThrow();
    try {
      assertWithinLimit("START", "staff", 2);
      throw new Error("не должно дойти");
    } catch (e) {
      expect((e as AppError).code).toBe("CONFLICT");
      expect((e as AppError).details).toMatchObject({ reason: "PLAN_LIMIT", limit: "staff", max: 2 });
    }
    expect(() => assertWithinLimit("BUSINESS", "registers", 3)).toThrow(AppError);
    expect(() => assertWithinLimit("PRO", "staff", 10_000)).not.toThrow();
  });

  it("неизвестный тариф считается START", () => {
    expect(normalizePlan(null)).toBe("START");
    expect(normalizePlan("GOLD")).toBe("START");
    expect(normalizePlan("PRO")).toBe("PRO");
  });
});

describe("тариф и сотрудники в БД", () => {
  const req = (method: string, path: string, cookie?: string, body?: unknown) =>
    new Request(`http://localhost${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function owner(login: string) {
    const res = await registerRoute(
      req("POST", "/api/v1/auth/register", undefined, {
        tenantName: `Plan ${login}`,
        storeName: "Store",
        fullName: "Owner",
        login,
        password: "correct-horse-battery",
      }),
    );
    expect(res.status).toBe(201);
    const { user } = await res.json();
    return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
  }
  const addStaff = (cookie: string, n: number) =>
    staffPost(
      req("POST", "/api/v1/users", cookie, {
        fullName: `S${n}`,
        login: `s${n}-${Math.random().toString(36).slice(2, 8)}@example.com`,
        password: "correct-horse-battery",
        role: "CASHIER",
      }),
    );
  const setPlan = (tenantId: string, plan: string) => db.query("UPDATE tenants SET plan = $2 WHERE id = $1", [tenantId, plan]);

  it("новый магазин получает START, а БД не принимает чужое значение", async () => {
    const o = await owner(`plan-default-${Date.now()}@example.com`);
    const { rows } = await db.query("SELECT plan FROM tenants WHERE id = $1", [o.tenantId]);
    expect(rows[0].plan).toBe("START");
    await expect(setPlan(o.tenantId, "GOLD")).rejects.toThrow(/tenants_plan_check/);
  });

  it("START: владелец + 1 сотрудник, второй сотрудник — отказ PLAN_LIMIT", async () => {
    const o = await owner(`plan-start-${Date.now()}@example.com`);
    expect((await addStaff(o.cookie, 1)).status).toBe(201);
    const res = await addStaff(o.cookie, 2);
    expect(res.status).toBe(409);
    expect((await res.json()).error.details).toMatchObject({ reason: "PLAN_LIMIT", limit: "staff", max: 2, plan: "START" });
  });

  it("отключённый не занимает место; включить обратно можно только при свободном месте", async () => {
    const o = await owner(`plan-react-${Date.now()}@example.com`);
    const first = await (await addStaff(o.cookie, 1)).json();
    const patch = (id: string, body: unknown) =>
      staffPatch(req("PATCH", `/api/v1/users/${id}`, o.cookie, body), { params: Promise.resolve({ id }) });
    expect((await patch(first.id, { isActive: false })).status).toBe(200);
    expect((await addStaff(o.cookie, 2)).status).toBe(201);
    const back = await patch(first.id, { isActive: true });
    expect(back.status).toBe(409);
    expect((await back.json()).error.details.reason).toBe("PLAN_LIMIT");
  });

  it("при переходе на BUSINESS лимит растёт до 5, на PRO — без ограничения", async () => {
    const o = await owner(`plan-up-${Date.now()}@example.com`);
    await setPlan(o.tenantId, "BUSINESS");
    for (let i = 1; i <= 4; i++) expect((await addStaff(o.cookie, i)).status).toBe(201);
    expect((await addStaff(o.cookie, 5)).status).toBe(409);
    await setPlan(o.tenantId, "PRO");
    for (let i = 5; i <= 8; i++) expect((await addStaff(o.cookie, i)).status).toBe(201);
  });

  it("одновременные запросы не обходят лимит", async () => {
    const o = await owner(`plan-race-${Date.now()}@example.com`);
    const results = await Promise.all([1, 2, 3, 4].map((i) => addStaff(o.cookie, i)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM users WHERE tenant_id = $1 AND is_active", [o.tenantId]);
    expect(rows[0].n).toBe(2);
  });

  it("сводка для страницы «Тариф»: тариф и занято; кассиру недоступна", async () => {
    const o = await owner(`plan-sum-${Date.now()}@example.com`);
    await addStaff(o.cookie, 1);
    const me = (await getCurrentUser(o.cookie.split("=")[1]))!;
    const summary = await getPlanSummary(me);
    expect(summary.plan).toBe("START");
    expect(summary.usage).toEqual({ staff: 2, registers: 1 });
    expect(summary.plans.map((p) => p.plan)).toEqual(["START", "BUSINESS", "PRO"]);
    await expect(getPlanSummary({ ...me, role: "CASHIER" })).rejects.toThrow(AppError);
  });
});

describe("словарь страницы «Тариф»", () => {
  it("названия тарифов и все строки есть на ru и uz-Latn", () => {
    const ru = shellMessages.ru as Record<string, string>;
    const uz = shellMessages["uz-Latn"] as Record<string, string>;
    for (const key of ["plan.name.START", "plan.name.BUSINESS", "plan.name.PRO", "plan.row.customers", "plan.row.storefront", "nav.plan", "tile.plan"]) {
      expect(ru[key]).toBeTruthy();
      expect(uz[key]).toBeTruthy();
    }
  });
});
