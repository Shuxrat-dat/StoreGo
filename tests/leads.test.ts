import { Client } from "pg";
import { POST as leadsPost } from "@/app/api/v1/leads/route";
import { prisma } from "@/lib/db";
import { getTestUrls } from "./test-env.cjs";

const KEY = "test-leads-api-key-0123456789abcdef";
const { ownerUrl, dbName } = getTestUrls();
let db: Client;

const GOOD = {
  name: "Test Owner",
  phone: "+998 90 123 45 67",
  storeName: "Test Market",
  city: "Tashkent",
  productsRange: "small",
  comment: "hello",
  intent: "demo",
  plan: "business",
};

// Значение null удаляет заголовок.
function post(body: unknown, headers: Record<string, string | null> = {}) {
  const base: Record<string, string> = { "content-type": "application/json", "x-lead-api-key": KEY, "x-client-ip": "203.0.113.1" };
  for (const [k, v] of Object.entries(headers)) {
    if (v === null) delete base[k];
    else base[k] = v;
  }
  return leadsPost(
    new Request("http://localhost/api/v1/leads", {
      method: "POST",
      headers: base,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function rows() {
  const { rows: r } = await db.query("SELECT * FROM leads WHERE source = 'landing' ORDER BY created_at");
  return r;
}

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
  process.env.LEADS_API_KEY = KEY;
  await db.query("DELETE FROM leads WHERE source = 'landing'");
});

describe("POST /api/v1/leads", () => {
  it("сохраняет заявку: статус NEW, телефон нормализован, IP только хэшем", async () => {
    const res = await post(GOOD);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    const [lead, ...rest] = await rows();
    expect(rest).toHaveLength(0);
    expect(lead).toMatchObject({
      name: "Test Owner",
      phone: "+998901234567",
      store_name: "Test Market",
      city: "Tashkent",
      products_range: "small",
      comment: "hello",
      intent: "demo",
      plan: "business",
      status: "NEW",
      source: "landing",
    });
    expect(lead.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(lead)).not.toContain("203.0.113.1");
  });

  it("пустой тариф сохраняется как NULL, лишние поля игнорируются", async () => {
    const res = await post({ ...GOOD, plan: "", website: "", elapsedMs: 4200, comment: undefined });
    expect(res.status).toBe(201);
    const [lead] = await rows();
    expect(lead.plan).toBeNull();
    expect(lead.comment).toBe("");
  });

  it("телефон принимается в разных форматах и приводится к +998XXXXXXXXX", async () => {
    let ip = 0;
    for (const phone of ["901234567", "998901234567", "+998-90-123-45-67", "(90) 123 45 67"]) {
      await db.query("DELETE FROM leads WHERE source = 'landing'");
      const res = await post({ ...GOOD, phone }, { "x-client-ip": `198.51.100.${++ip}` });
      expect(res.status).toBe(201);
      expect((await rows())[0].phone).toBe("+998901234567");
    }
  });

  it("управляющие символы в тексте заменяются пробелами", async () => {
    const res = await post({ ...GOOD, name: "Al\u0000i\nce  Smith" });
    expect(res.status).toBe(201);
    expect((await rows())[0].name).toBe("Al i ce Smith");
  });

  it("без ключа и с неверным ключом — 401, строк нет", async () => {
    for (const headers of [{ "x-lead-api-key": null }, { "x-lead-api-key": "wrong-key-wrong-key-wrong" }]) {
      const res = await post(GOOD, headers);
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
    }
    expect(await rows()).toHaveLength(0);
  });

  it("ключ не настроен на сервере — приём выключен (500), строк нет", async () => {
    delete process.env.LEADS_API_KEY;
    const res = await post(GOOD);
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("INTERNAL");
    process.env.LEADS_API_KEY = "short";
    expect((await post(GOOD)).status).toBe(500);
    expect(await rows()).toHaveLength(0);
  });

  it.each([
    ["короткое имя", { name: "A" }],
    ["неверный телефон", { phone: "12345" }],
    ["пустой магазин", { storeName: "" }],
    ["короткий город", { city: "x" }],
    ["неизвестный диапазон товаров", { productsRange: "huge" }],
    ["неизвестная цель", { intent: "buy" }],
    ["неизвестный тариф", { plan: "enterprise" }],
    ["длинный комментарий", { comment: "x".repeat(1001) }],
    ["нет обязательного поля", { city: undefined }],
  ])("422: %s", async (_title, patch) => {
    const res = await post({ ...GOOD, ...patch });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    expect(await rows()).toHaveLength(0);
  });

  it("невалидный JSON — 422", async () => {
    const res = await post("{bad");
    expect(res.status).toBe(422);
  });

  it("повтор открытой заявки с тем же телефоном не создаёт дубль и отвечает так же", async () => {
    const first = await post(GOOD);
    const second = await post({ ...GOOD, name: "Other Name", comment: "second" }, { "x-client-ip": "198.51.100.9" });
    expect(second.status).toBe(first.status);
    expect(await second.json()).toEqual({ ok: true });
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0].comment).toBe("hello");
  });

  it("заявка в работе (IN_PROGRESS) тоже считается открытой", async () => {
    await post(GOOD);
    await db.query("UPDATE leads SET status = 'IN_PROGRESS' WHERE source = 'landing'");
    await post(GOOD, { "x-client-ip": "198.51.100.9" });
    expect(await rows()).toHaveLength(1);
  });

  it("после CONNECTED или REJECTED тот же телефон может подать новую заявку", async () => {
    await post(GOOD);
    await db.query("UPDATE leads SET status = 'REJECTED' WHERE source = 'landing'");
    await post(GOOD, { "x-client-ip": "198.51.100.9" });
    await db.query("UPDATE leads SET status = 'CONNECTED' WHERE source = 'landing' AND status = 'NEW'");
    await post(GOOD, { "x-client-ip": "198.51.100.10" });
    const all = await rows();
    expect(all).toHaveLength(3);
    expect(all.map((l) => l.status).sort()).toEqual(["CONNECTED", "NEW", "REJECTED"]);
  });

  it("лимит: шестая новая заявка с одного IP за час — 429, другой IP проходит", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await post({ ...GOOD, phone: `9012345${i}0` })).status).toBe(201);
    }
    const limited = await post({ ...GOOD, phone: "901234599" });
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.code).toBe("RATE_LIMITED");
    expect(await rows()).toHaveLength(5);

    const other = await post({ ...GOOD, phone: "901234599" }, { "x-client-ip": "198.51.100.77" });
    expect(other.status).toBe(201);
    expect(await rows()).toHaveLength(6);
  });

  it("заявки старше часа в лимит не входят", async () => {
    for (let i = 0; i < 5; i++) await post({ ...GOOD, phone: `9012345${i}0` });
    await db.query("UPDATE leads SET created_at = now() - interval '2 hours' WHERE source = 'landing'");
    expect((await post({ ...GOOD, phone: "901234599" })).status).toBe(201);
  });

  it("10 параллельных заявок с одним телефоном дают ровно одну строку", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => post(GOOD, { "x-client-ip": `198.51.100.${100 + i}` })),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await rows()).toHaveLength(1);
  });

  it("параллельные заявки с одного IP не обходят лимит", async () => {
    const results = await Promise.all(
      Array.from({ length: 9 }, (_, i) => post({ ...GOOD, phone: `9012346${i}0` })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(4);
    expect(await rows()).toHaveLength(5);
  });
});

describe("доступ роли приложения к таблице leads", () => {
  it("pos_app не может ни читать, ни писать leads напрямую", async () => {
    await post(GOOD);
    await expect(prisma.$queryRaw`SELECT count(*) FROM leads`).rejects.toThrow(/permission denied/i);
    await expect(
      prisma.$executeRaw`INSERT INTO leads (name, phone, store_name, city, products_range, intent, ip_hash, updated_at)
        VALUES ('Xx', '+998901111111', 'Xx', 'Xx', 'small', 'demo', ${"0".repeat(64)}, now())`,
    ).rejects.toThrow(/permission denied/i);
    await expect(prisma.$executeRaw`UPDATE leads SET status = 'CONNECTED'`).rejects.toThrow(/permission denied/i);
    await expect(prisma.$executeRaw`DELETE FROM leads`).rejects.toThrow(/permission denied/i);
    expect(await rows()).toHaveLength(1);
  });
});
