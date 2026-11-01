import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { DELETE as scaleDelete, GET as scaleGet, PUT as scalePut } from "@/app/api/v1/equipment/scale/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { resolveScaleProfile } from "@/modules/equipment/scale";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const req = (method: string, cookie?: string, body?: unknown) =>
  new Request("http://localhost/api/v1/equipment/scale", {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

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
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string, storeId: user.storeId as string };
}

async function cashier(tenantId: string) {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', 'Cashier', 'CASHIER'::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `cashier-${tenantId.slice(0, 6)}@example.com`],
  );
  const token = `token-cashier-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return `session=${token}`;
}

// Синтетические этикетки: "2" + PLU(6) + вес(5, граммы) + контрольная цифра.
function label(plu: string, grams: string): string {
  const body = `2${plu}${grams}`;
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(body[i]) * w;
  return body + ((10 - (sum % 10)) % 10);
}
const profile = { prefix: "2", length: 13, pluStart: 1, pluLength: 6, valueStart: 7, valueLength: 5, valueKind: "weight", divisor: 1000, checkDigit: true };
const samples = [
  { code: label("000123", "01250"), value: "1.25" },
  { code: label("004567", "00780"), value: "0,78" },
];

let owner: Awaited<ReturnType<typeof registerOwner>>;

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
  owner = await registerOwner("owner@example.com");
});

describe("профиль весовой этикетки магазина", () => {
  it("нет профиля -> null; после сохранения читается; сброс возвращает null; для кассы доступен без прав", async () => {
    expect(await (await scaleGet(req("GET", owner.cookie))).json()).toEqual({ profile: null });
    const saved = await scalePut(req("PUT", owner.cookie, { profile, samples }));
    expect(saved.status).toBe(200);
    expect((await (await scaleGet(req("GET", owner.cookie))).json()).profile).toEqual(profile);
    expect(await resolveScaleProfile(owner.tenantId, owner.storeId)).toEqual(profile);
    expect(await (await scaleDelete(req("DELETE", owner.cookie))).json()).toEqual({ profile: null });
    expect(await resolveScaleProfile(owner.tenantId, owner.storeId)).toBeNull();
  });

  it("профиль, не подходящий к образцам, не сохраняется (SCALE_SAMPLE_MISMATCH); неверный профиль и мало образцов — 422", async () => {
    const wrongValue = await scalePut(req("PUT", owner.cookie, { profile, samples: [samples[0], { ...samples[1], value: "9.9" }] }));
    expect(wrongValue.status).toBe(422);
    expect((await wrongValue.json()).error.details.reason).toBe("SCALE_SAMPLE_MISMATCH");
    expect((await scalePut(req("PUT", owner.cookie, { profile: { ...profile, valueStart: 5 }, samples }))).status).toBe(422);
    expect((await scalePut(req("PUT", owner.cookie, { profile, samples: [samples[0]] }))).status).toBe(422);
    expect(await resolveScaleProfile(owner.tenantId, owner.storeId)).toBeNull();
  });

  it("повторное сохранение заменяет профиль, а не дублирует строку", async () => {
    await scalePut(req("PUT", owner.cookie, { profile, samples }));
    const priced = { ...profile, valueKind: "price", divisor: 1 };
    const priceSamples = [
      { code: label("000123", "12500"), value: "12500" },
      { code: label("000123", "08000"), value: "8000" },
    ];
    expect((await scalePut(req("PUT", owner.cookie, { profile: priced, samples: priceSamples }))).status).toBe(200);
    expect((await db.query("SELECT count(*)::int AS n FROM device_settings WHERE kind = 'SCALE_LABEL'")).rows[0].n).toBe(1);
    expect((await resolveScaleProfile(owner.tenantId, owner.storeId))?.valueKind).toBe("price");
  });

  it("права: кассир 403, без входа 401; профиль одного магазина не виден другому", async () => {
    const cashierCookie = await cashier(owner.tenantId);
    for (const [h, m, body] of [[scaleGet, "GET", undefined], [scalePut, "PUT", { profile, samples }], [scaleDelete, "DELETE", undefined]] as const) {
      expect((await h(req(m, cashierCookie, body))).status).toBe(403);
      expect((await h(req(m, undefined, body))).status).toBe(401);
    }
    await scalePut(req("PUT", owner.cookie, { profile, samples }));
    const other = await registerOwner("other@example.com");
    expect(await (await scaleGet(req("GET", other.cookie))).json()).toEqual({ profile: null });
    expect(await resolveScaleProfile(other.tenantId, other.storeId)).toBeNull();
  });
});
