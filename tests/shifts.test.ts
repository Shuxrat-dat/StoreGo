import { Client } from "pg";
import { GET as meGet } from "@/app/api/v1/auth/me/route";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as registersGet } from "@/app/api/v1/registers/route";
import { POST as closePost } from "@/app/api/v1/shifts/[id]/close/route";
import { GET as currentGet } from "@/app/api/v1/shifts/current/route";
import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { prisma } from "@/lib/db";
import { withTenant } from "@/lib/tenant-context";
import { hashToken } from "@/modules/auth/service";
import { requireOpenShift } from "@/modules/shifts/service";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl, dbName } = getTestUrls();
let db: Client;

function req(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const registers = (cookie?: string) => registersGet(req("GET", "/api/v1/registers", cookie));
const current = (cookie?: string) => currentGet(req("GET", "/api/v1/shifts/current", cookie));
const open = (cookie: string | undefined, body: unknown) => openPost(req("POST", "/api/v1/shifts/open", cookie, body));
const close = (id: string, cookie: string | undefined, body: unknown) =>
  closePost(req("POST", `/api/v1/shifts/${id}/close`, cookie, body), { params: Promise.resolve({ id }) });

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
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

// Сотрудник создаётся под владельцем БД (API пользователей появится позже) с готовой сессией в магазине владельца.
async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER", n = 1) {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}${n}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${n}-${tenantId}`;
  await db.query(
    "INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
    [rows[0].id, tenantId, hashToken(token)],
  );
  return `session=${token}`;
}

async function firstRegisterId(cookie: string): Promise<string> {
  const list = await (await registers(cookie)).json();
  return list[0].id;
}

let owner: { cookie: string; tenantId: string };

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

describe("кассы", () => {
  it("при регистрации создаётся касса Kassa 1", async () => {
    const res = await registers(owner.cookie);
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.map((r: { name: string }) => r.name)).toEqual(["Kassa 1"]);
  });

  it("без входа — 401", async () => {
    expect((await registers()).status).toBe(401);
  });

  it("список касс показывает, какая занята, кем и с какого времени; своя смена помечена mine", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await (await registers(cashier)).json())[0].busy).toBeNull();

    expect((await open(cashier, { registerId, openingCash: "0" })).status).toBe(201);
    const seenByOwner = (await (await registers(owner.cookie)).json())[0];
    expect(seenByOwner).toMatchObject({ id: registerId, name: "Kassa 1", busy: { cashierName: "CASHIER", mine: false } });
    expect(new Date(seenByOwner.busy.openedAt).toString()).not.toBe("Invalid Date");
    expect((await (await registers(cashier)).json())[0].busy.mine).toBe(true);
  });

  it("другой магазин не видит чужие кассы и смены", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    await open(owner.cookie, { registerId, openingCash: "0" });
    const other = await registerOwner("other@example.com");
    const list = await (await registers(other.cookie)).json();
    expect(list).toHaveLength(1);
    expect(list[0].id).not.toBe(registerId);
    expect(list[0].busy).toBeNull();
  });

  it("кладовщику смены недоступны — 403", async () => {
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await registers(keeper)).status).toBe(403);
  });
});

describe("открытие смены", () => {
  it("до открытия текущей смены нет", async () => {
    expect(await (await current(owner.cookie)).json()).toEqual({ shift: null });
  });

  it("открывается с начальной суммой, видна как текущая", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const res = await open(owner.cookie, { registerId, openingCash: "100000" });
    expect(res.status).toBe(201);
    const shift = await res.json();
    expect(shift.openingCash).toBe("100000.00");
    expect(shift.registerName).toBe("Kassa 1");
    expect(shift.closedAt).toBeNull();

    const cur = (await (await current(owner.cookie)).json()).shift;
    expect(cur.id).toBe(shift.id);
  });

  it("вторая открытая смена у того же пользователя — 409", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    expect((await open(owner.cookie, { registerId, openingCash: "0" })).status).toBe(201);
    expect((await open(owner.cookie, { registerId, openingCash: "0" })).status).toBe(409);
  });

  it("на одной кассе не может быть двух открытых смен — 409", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await open(owner.cookie, { registerId, openingCash: "0" })).status).toBe(201);
    expect((await open(cashier, { registerId, openingCash: "0" })).status).toBe(409);
  });

  it("отказ объясняет причину: касса занята другим кассиром (имя и время), без лишних данных", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await open(cashier, { registerId, openingCash: "0" })).status).toBe(201);
    const res = await open(owner.cookie, { registerId, openingCash: "0" });
    expect(res.status).toBe(409);
    const { error } = await res.json();
    expect(error.code).toBe("CONFLICT");
    expect(error.details).toEqual({ reason: "REGISTER_BUSY", registerName: "Kassa 1", cashierName: "CASHIER", openedAt: expect.any(String) });
  });

  it("отказ объясняет причину: у пользователя уже открыта смена (в другом окне или на другой кассе)", async () => {
    const first = await firstRegisterId(owner.cookie);
    expect((await open(owner.cookie, { registerId: first, openingCash: "0" })).status).toBe(201);
    const { rows } = await db.query(
      "INSERT INTO registers (tenant_id, store_id, name, updated_at) VALUES ($1, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), 'Kassa 2', now()) RETURNING id",
      [owner.tenantId],
    );
    const res = await open(owner.cookie, { registerId: rows[0].id, openingCash: "0" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.details).toEqual({ reason: "OWN_SHIFT_OPEN", registerName: "Kassa 1", openedAt: expect.any(String) });
    // Та же ситуация на той же кассе: своя смена важнее «касса занята».
    const same = await open(owner.cookie, { registerId: first, openingCash: "0" });
    expect((await same.json()).error.details.reason).toBe("OWN_SHIFT_OPEN");
  });

  it("свободная вторая касса: другой кассир открывает смену на ней, занятая первая отказывает с именем", async () => {
    const first = await firstRegisterId(owner.cookie);
    const { rows } = await db.query(
      "INSERT INTO registers (tenant_id, store_id, name, updated_at) VALUES ($1, (SELECT id FROM stores WHERE tenant_id = $1 LIMIT 1), 'Kassa 2', now()) RETURNING id",
      [owner.tenantId],
    );
    const cashier = await staff(owner.tenantId, "CASHIER");
    expect((await open(owner.cookie, { registerId: first, openingCash: "0" })).status).toBe(201);
    expect((await open(cashier, { registerId: first, openingCash: "0" })).status).toBe(409);
    expect((await open(cashier, { registerId: rows[0].id, openingCash: "0" })).status).toBe(201);
    const list = await (await registers(owner.cookie)).json();
    expect(list.map((r: { name: string; busy: { cashierName: string } | null }) => [r.name, r.busy?.cashierName ?? null])).toEqual([
      ["Kassa 1", "Owner"],
      ["Kassa 2", "CASHIER"],
    ]);
  });

  it("кладовщик не может открыть смену — 403", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const keeper = await staff(owner.tenantId, "STOREKEEPER");
    expect((await open(keeper, { registerId, openingCash: "0" })).status).toBe(403);
  });

  it("неверная сумма и не uuid кассы — 422", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    expect((await open(owner.cookie, { registerId, openingCash: "-5" })).status).toBe(422);
    expect((await open(owner.cookie, { registerId, openingCash: "10.555" })).status).toBe(422);
    expect((await open(owner.cookie, { registerId: "nope", openingCash: "0" })).status).toBe(422);
  });

  it("чужая касса недоступна — 404", async () => {
    const other = await registerOwner("other@example.com");
    const foreignRegisterId = await firstRegisterId(other.cookie);
    expect((await open(owner.cookie, { registerId: foreignRegisterId, openingCash: "0" })).status).toBe(404);
  });
});

describe("закрытие смены", () => {
  async function openOwnShift(openingCash = "100000") {
    const registerId = await firstRegisterId(owner.cookie);
    return (await (await open(owner.cookie, { registerId, openingCash })).json()) as { id: string };
  }

  // Вторая касса нужна, чтобы у кассира и владельца были разные открытые смены.
  async function secondRegister(): Promise<string> {
    const { rows } = await db.query(
      `INSERT INTO registers (tenant_id, store_id, name, updated_at)
       SELECT tenant_id, id, 'Kassa 2', now() FROM stores WHERE tenant_id = $1 RETURNING id`,
      [owner.tenantId],
    );
    return rows[0].id;
  }

  it("показывает ожидаемую сумму и расхождение (недостача — минус)", async () => {
    const shift = await openOwnShift("100000");
    const res = await close(shift.id, owner.cookie, { countedCash: "99500.50" });
    expect(res.status).toBe(200);
    const closed = await res.json();
    // Продаж ещё нет (T12): ожидаемая сумма равна начальной.
    expect(closed.expectedCash).toBe("100000.00");
    expect(closed.countedCash).toBe("99500.50");
    expect(closed.difference).toBe("-499.50");
    expect(closed.closedAt).not.toBeNull();
  });

  it("излишек — плюс; после закрытия текущей смены нет", async () => {
    const shift = await openOwnShift("0");
    const closed = await (await close(shift.id, owner.cookie, { countedCash: "1200" })).json();
    expect(closed.difference).toBe("1200.00");
    expect(await (await current(owner.cookie)).json()).toEqual({ shift: null });
  });

  it("повторное закрытие — 409", async () => {
    const shift = await openOwnShift();
    expect((await close(shift.id, owner.cookie, { countedCash: "1" })).status).toBe(200);
    expect((await close(shift.id, owner.cookie, { countedCash: "1" })).status).toBe(409);
  });

  it("после закрытия можно открыть новую смену", async () => {
    const shift = await openOwnShift();
    await close(shift.id, owner.cookie, { countedCash: "1" });
    const registerId = await firstRegisterId(owner.cookie);
    expect((await open(owner.cookie, { registerId, openingCash: "0" })).status).toBe(201);
  });

  it("кассир не закрывает чужую смену — 403, владелец закрывает — 200", async () => {
    const cashier = await staff(owner.tenantId, "CASHIER");
    const registerId = await firstRegisterId(owner.cookie);
    const own = await (await open(owner.cookie, { registerId, openingCash: "0" })).json();
    expect((await close(own.id, cashier, { countedCash: "0" })).status).toBe(403);

    const cashierShift = await (await open(cashier, { registerId: await secondRegister(), openingCash: "0" })).json();
    expect((await close(cashierShift.id, owner.cookie, { countedCash: "0" })).status).toBe(200);
  });

  it("смена другого магазина — 404", async () => {
    const other = await registerOwner("other@example.com");
    const otherShift = await (
      await open(other.cookie, { registerId: await firstRegisterId(other.cookie), openingCash: "0" })
    ).json();
    expect((await close(otherShift.id, owner.cookie, { countedCash: "0" })).status).toBe(404);
  });

  it("сумма пересчёта проверяется — 422", async () => {
    const shift = await openOwnShift();
    expect((await close(shift.id, owner.cookie, { countedCash: "abc" })).status).toBe(422);
  });
});

describe("продавать можно только в открытой смене", () => {
  async function actor() {
    return (await (await meGet(req("GET", "/api/v1/auth/me", owner.cookie))).json()).user;
  }

  it("открытая смена проходит проверку", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const shift = await (await open(owner.cookie, { registerId, openingCash: "0" })).json();
    const user = await actor();
    await expect(withTenant(user.tenantId, (tx) => requireOpenShift(tx, user, shift.id))).resolves.toBeTruthy();
  });

  it("закрытая смена не проходит проверку", async () => {
    const registerId = await firstRegisterId(owner.cookie);
    const shift = await (await open(owner.cookie, { registerId, openingCash: "0" })).json();
    await close(shift.id, owner.cookie, { countedCash: "0" });
    const user = await actor();
    await expect(withTenant(user.tenantId, (tx) => requireOpenShift(tx, user, shift.id))).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
  });

  it("несуществующая смена не проходит проверку", async () => {
    const user = await actor();
    await expect(
      withTenant(user.tenantId, (tx) => requireOpenShift(tx, user, "00000000-0000-4000-8000-000000000000")),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("изоляция магазинов", () => {
  it("кассы другого магазина не видны", async () => {
    const other = await registerOwner("other@example.com");
    const mine = await (await registers(owner.cookie)).json();
    const theirs = await (await registers(other.cookie)).json();
    expect(mine).toHaveLength(1);
    expect(theirs).toHaveLength(1);
    expect(mine[0].id).not.toBe(theirs[0].id);
  });
});
