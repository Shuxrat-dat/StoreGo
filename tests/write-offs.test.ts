import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { POST as purchasesPost } from "@/app/api/v1/purchases/route";
import { GET as summaryGet } from "@/app/api/v1/reports/summary/route";
import { PUT as itemsPut } from "@/app/api/v1/stocktakes/[id]/items/route";
import { POST as postPost } from "@/app/api/v1/stocktakes/[id]/post/route";
import { POST as stocktakesPost } from "@/app/api/v1/stocktakes/route";
import { GET as writeOffsGet, POST as writeOffsPost } from "@/app/api/v1/write-offs/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { renderEvent } from "@/modules/notifications/events";
import { getTestUrls } from "./test-env.cjs";

// Списание товара (H3, D94).

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const req = (method: string, path: string, cookie?: string, body?: unknown) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function registerOwner(login: string) {
  const res = await registerRoute(
    req("POST", "/api/v1/auth/register", undefined, { tenantName: `T ${login}`, storeName: "Store", fullName: "Owner", login, password: "correct-horse-battery" }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "CASHIER" | "STOREKEEPER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role === "STOREKEEPER" ? "Кладовщик" : "Кассир", role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query("INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')", [rows[0].id, tenantId, hashToken(token)]);
  return { cookie: `session=${token}`, id: rows[0].id as string };
}

type Body = { productId: string; qty: string; reason: string; note?: string; clientUuid?: string };
const writeOff = (cookie: string, b: Body) => writeOffsPost(req("POST", "/api/v1/write-offs", cookie, { clientUuid: b.clientUuid ?? randomUUID(), ...b }));
const balance = async (productId: string) => ((await db.query("SELECT qty FROM stock_balances WHERE product_id = $1", [productId])).rows[0]?.qty ?? "0") as string;

let owner: Awaited<ReturnType<typeof registerOwner>>;
let juice: string;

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
  const pcs = (await db.query("SELECT id FROM units WHERE tenant_id = $1 AND code = 'pcs'", [owner.tenantId])).rows[0].id;
  juice = (await (await productsPost(req("POST", "/api/v1/products", owner.cookie, { name: "Сок", unitId: pcs, salePrice: "5000" }))).json()).id;
  expect((await purchasesPost(req("POST", "/api/v1/purchases", owner.cookie, { items: [{ productId: juice, qty: "10", unitCost: "3000" }] }))).status).toBe(201);
});

describe("списание", () => {
  it("кладовщик списывает: остаток, движение WRITE_OFF, сумма по себестоимости, журнал; повтор не дублирует", async () => {
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    const clientUuid = randomUUID();
    const res = await writeOff(keeper.cookie, { productId: juice, qty: "2", reason: "EXPIRED", clientUuid });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ number: 1, qty: "2.000", reason: "EXPIRED", unitCost: "3000.00", totalCost: "6000.00", createdBy: "Кладовщик" });
    expect((await writeOff(keeper.cookie, { productId: juice, qty: "2", reason: "EXPIRED", clientUuid })).status).toBe(200);
    expect(await balance(juice)).toBe("8.000");
    const moves = await db.query("SELECT qty, unit_cost FROM stock_movements WHERE type = 'WRITE_OFF'");
    expect(moves.rows).toEqual([{ qty: "-2.000", unit_cost: "3000.00" }]);
    const log = await db.query("SELECT details FROM audit_log WHERE action = 'stock.write_off'");
    expect(log.rows).toEqual([{ details: { number: 1, name: "Сок", qty: "2.000", reason: "EXPIRED", totalCost: "6000.00" } }]);
    const list = await (await writeOffsGet(req("GET", "/api/v1/write-offs", owner.cookie))).json();
    expect(list.items).toHaveLength(1);
  });

  it("для кражи и «другого» нужен комментарий; дробное штучного — 422; кассиру — 403; чужому магазину — 404", async () => {
    expect((await writeOff(owner.cookie, { productId: juice, qty: "1", reason: "THEFT" })).status).toBe(422);
    expect((await writeOff(owner.cookie, { productId: juice, qty: "1", reason: "OTHER", note: "ab" })).status).toBe(422);
    expect((await writeOff(owner.cookie, { productId: juice, qty: "1", reason: "THEFT", note: "Пропало с витрины" })).status).toBe(201);
    expect((await writeOff(owner.cookie, { productId: juice, qty: "0.5", reason: "DAMAGED" })).status).toBe(422);
    expect((await writeOff(owner.cookie, { productId: juice, qty: "0", reason: "DAMAGED" })).status).toBe(422);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await writeOff(cashier.cookie, { productId: juice, qty: "1", reason: "DAMAGED" })).status).toBe(403);
    const other = await registerOwner("beta@example.com");
    expect((await writeOff(other.cookie, { productId: juice, qty: "1", reason: "DAMAGED" })).status).toBe(404);
    expect(await balance(juice)).toBe("9.000");
  });

  it("отчёт о прибыли: потери = списания + недостача ревизии − излишек; прибыль с учётом потерь", async () => {
    await writeOff(owner.cookie, { productId: juice, qty: "1", reason: "DAMAGED" });
    const { id } = await (await stocktakesPost(req("POST", "/api/v1/stocktakes", owner.cookie, {}))).json();
    await itemsPut(req("PUT", `/api/v1/stocktakes/${id}/items`, owner.cookie, { productId: juice, countedQty: "7" }), params(id));
    expect((await postPost(req("POST", `/api/v1/stocktakes/${id}/post`, owner.cookie), params(id))).status).toBe(200);
    const summary = await (await summaryGet(req("GET", "/api/v1/reports/summary", owner.cookie))).json();
    // Списано 1 × 3000 и недостача 2 × 3000 = 9000; продаж нет — прибыль 0, с учётом потерь −9000.
    expect(summary).toMatchObject({ profit: "0.00", losses: "9000.00", netProfit: "-9000.00" });
  });
});

describe("уведомление о списании", () => {
  it("владельцу и администратору с причиной и суммой; кладовщику — нет", () => {
    const snapshot = {
      version: 1 as const,
      event: "write_off" as const,
      number: 4,
      name: "Сок",
      qty: "2.000",
      unitCode: "pcs",
      reason: "THEFT",
      note: "Пропало с витрины",
      totalCost: "6000.00",
      by: "Кладовщик",
      storeName: "Store",
      at: new Date("2026-12-04T10:00:00Z").toISOString(),
    };
    const text = renderEvent({ snapshot, role: "OWNER", locale: "ru" })!;
    expect(text).toContain("Списание №4");
    expect(text).toContain("кража (Пропало с витрины)");
    expect(text).toMatch(/6\s000/);
    expect(renderEvent({ snapshot, role: "ADMIN", locale: "uz-Latn" })).toContain("o‘g‘irlik");
    expect(renderEvent({ snapshot, role: "STOREKEEPER", locale: "ru" })).toBeNull();
  });
});
