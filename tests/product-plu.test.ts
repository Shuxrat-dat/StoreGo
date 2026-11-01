import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { PUT as scalePut } from "@/app/api/v1/equipment/scale/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/modules/auth/service";
import { getPosCatalog } from "@/modules/inventory/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const json = (cookie: string, method: string, path: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost", cookie },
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
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

const unitId = async (tenantId: string, code: string) => (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = $2", [tenantId, code])).rows[0].id as string;

let owner: Awaited<ReturnType<typeof registerOwner>>;
let kg: string;
let pcs: string;

const create = (body: Record<string, unknown>, cookie = owner.cookie) =>
  productsPost(json(cookie, "POST", "/api/v1/products", { name: "Яблоки", unitId: kg, isWeighed: true, salePrice: "12000", ...body }));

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
  owner = await registerOwner("alpha@example.com");
  kg = await unitId(owner.tenantId, "kg");
  pcs = await unitId(owner.tenantId, "pcs");
});

describe("код товара на весах (PLU)", () => {
  it("хранится без ведущих нулей, отдаётся в карточке; пустой и null — не задан", async () => {
    const res = await create({ plu: "000123" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ plu: "123", isWeighed: true });
    expect((await (await create({ name: "Груши" })).json()).plu).toBeNull();
    expect((await (await create({ name: "Сливы", plu: null })).json()).plu).toBeNull();
  });

  it("неверный код — 422: не цифры, длиннее 8, ноль; у штучного товара — PLU_NEEDS_WEIGHED", async () => {
    for (const plu of ["12a", "123456789", "0", "000"]) expect((await create({ plu })).status).toBe(422);
    const piece = await create({ name: "Хлеб", unitId: pcs, isWeighed: false, plu: "55" });
    expect(piece.status).toBe(422);
    expect((await piece.json()).error.details.reason).toBe("PLU_NEEDS_WEIGHED");
  });

  it("код уникален в организации (000123 и 123 — один код), в другой организации тот же код свободен", async () => {
    expect((await create({ plu: "123" })).status).toBe(201);
    const dup = await create({ name: "Другой", plu: "000123" });
    expect(dup.status).toBe(409);
    expect((await dup.json()).error.details.reason).toBe("PLU_TAKEN");
    const other = await registerOwner("beta@example.com");
    expect((await create({ plu: "123", unitId: await unitId(other.tenantId, "kg") }, other.cookie)).status).toBe(201);
  });

  it("правка: задать, занять чужой код нельзя, освободить; снять «весовой» с кодом нельзя", async () => {
    const created = await (await create({ plu: "77" })).json();
    const patch = (body: Record<string, unknown>) => productPatch(json(owner.cookie, "PATCH", `/api/v1/products/${created.id}`, body), { params: Promise.resolve({ id: created.id }) });
    expect((await patch({ plu: "0077" })).status).toBe(200);
    expect((await patch({ isWeighed: false })).status).toBe(422);
    await create({ name: "Другой", plu: "88" });
    expect((await patch({ plu: "88" })).status).toBe(409);
    expect((await (await patch({ plu: null })).json()).plu).toBeNull();
    expect((await patch({ isWeighed: false })).status).toBe(200);
  });
});

describe("кассовый каталог: PLU и формат этикетки", () => {
  it("товар приходит с plu; профиль весов магазина — в каталоге, без профиля null", async () => {
    await create({ plu: "123" });
    const actor = await getCurrentUser(owner.cookie.split("=")[1]);
    const before = await getPosCatalog(actor);
    expect(before.scaleProfile).toBeNull();
    expect(before.products.find((p) => p.name === "Яблоки")?.plu).toBe("123");

    const profile = { prefix: "2", length: 13, pluStart: 1, pluLength: 6, valueStart: 7, valueLength: 5, valueKind: "weight", divisor: 1000, checkDigit: false };
    const mk = (plu: string, grams: string) => `2${plu}${grams}0`;
    const samples = [
      { code: mk("000123", "01250"), value: "1.25" },
      { code: mk("000123", "00780"), value: "0.78" },
    ];
    expect((await scalePut(json(owner.cookie, "PUT", "/api/v1/equipment/scale", { profile, samples }))).status).toBe(200);
    expect((await getPosCatalog(actor)).scaleProfile).toEqual(profile);
  });
});
