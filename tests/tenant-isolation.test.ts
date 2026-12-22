import { Client } from "pg";
import { prisma } from "@/lib/db";
import { withTenant } from "@/lib/tenant-context";
import { getTestUrls } from "./test-env.cjs";

// Данные двух магазинов создаются под владельцем (он обходит RLS),
// проверки идут под pos_app через withTenant.
const { ownerUrl, dbName } = getTestUrls();
let owner: Client;

type Ids = {
  tenant: string;
  store: string;
  user: string;
  session: string;
  unit: string;
  category: string;
  product: string;
  barcode: string;
};
let A: Ids;
let B: Ids;

async function seedTenant(name: string): Promise<Ids> {
  const t = await owner.query("INSERT INTO tenants (name, updated_at) VALUES ($1, now()) RETURNING id", [name]);
  const tenant = t.rows[0].id;
  const s = await owner.query(
    "INSERT INTO stores (tenant_id, name, updated_at) VALUES ($1, $2, now()) RETURNING id",
    [tenant, `${name} store`],
  );
  const store = s.rows[0].id;
  const u = await owner.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
     VALUES ($1, $2, 'x', $3, 'OWNER', $4, now()) RETURNING id`,
    [tenant, `${name.toLowerCase()}@example.com`, name, store],
  );
  const user = u.rows[0].id;
  const se = await owner.query(
    `INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + interval '1 hour') RETURNING id`,
    [user, tenant, `hash-${name}`],
  );
  const un = await owner.query(
    "INSERT INTO units (tenant_id, code, updated_at) VALUES ($1, 'pcs', now()) RETURNING id",
    [tenant],
  );
  const ca = await owner.query(
    "INSERT INTO categories (tenant_id, name, updated_at) VALUES ($1, $2, now()) RETURNING id",
    [tenant, `${name} cat`],
  );
  const pr = await owner.query(
    `INSERT INTO products (tenant_id, name, unit_id, category_id, sale_price, updated_at)
     VALUES ($1, $2, $3, $4, 100, now()) RETURNING id`,
    [tenant, `${name} product`, un.rows[0].id, ca.rows[0].id],
  );
  const bc = await owner.query(
    "INSERT INTO barcodes (tenant_id, product_id, code) VALUES ($1, $2, $3) RETURNING id",
    [tenant, pr.rows[0].id, "1234567890"],
  );
  return {
    tenant,
    store,
    user,
    session: se.rows[0].id,
    unit: un.rows[0].id,
    category: ca.rows[0].id,
    product: pr.rows[0].id,
    barcode: bc.rows[0].id,
  };
}

beforeAll(async () => {
  owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
});

beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await owner.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  A = await seedTenant("A");
  B = await seedTenant("B");
});

afterAll(async () => {
  await owner.end();
  await prisma.$disconnect();
});

describe("RLS: изоляция магазинов", () => {
  it("pos_app не обходит RLS и не владелец таблиц", async () => {
    const [{ rolbypassrls, rolsuper }] = await prisma.$queryRaw<{ rolbypassrls: boolean; rolsuper: boolean }[]>`
      SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`;
    expect(rolbypassrls).toBe(false);
    expect(rolsuper).toBe(false);
  });

  it("список: A видит только свои строки во всех таблицах", async () => {
    await withTenant(A.tenant, async (tx) => {
      expect((await tx.tenant.findMany()).map((r) => r.id)).toEqual([A.tenant]);
      expect((await tx.store.findMany()).map((r) => r.id)).toEqual([A.store]);
      expect((await tx.user.findMany()).map((r) => r.id)).toEqual([A.user]);
      expect((await tx.session.findMany()).map((r) => r.id)).toEqual([A.session]);
      expect((await tx.unit.findMany()).map((r) => r.id)).toEqual([A.unit]);
      expect((await tx.category.findMany()).map((r) => r.id)).toEqual([A.category]);
      expect((await tx.product.findMany()).map((r) => r.id)).toEqual([A.product]);
      expect((await tx.barcode.findMany()).map((r) => r.id)).toEqual([A.barcode]);
    });
  });

  it("по id: A не читает данные B", async () => {
    await withTenant(A.tenant, async (tx) => {
      expect(await tx.tenant.findUnique({ where: { id: B.tenant } })).toBeNull();
      expect(await tx.store.findUnique({ where: { id: B.store } })).toBeNull();
      expect(await tx.user.findUnique({ where: { id: B.user } })).toBeNull();
      expect(await tx.session.findUnique({ where: { id: B.session } })).toBeNull();
      expect(await tx.unit.findUnique({ where: { id: B.unit } })).toBeNull();
      expect(await tx.category.findUnique({ where: { id: B.category } })).toBeNull();
      expect(await tx.product.findUnique({ where: { id: B.product } })).toBeNull();
      expect(await tx.barcode.findUnique({ where: { id: B.barcode } })).toBeNull();
    });
  });

  it("A не меняет данные B (ни по id, ни пакетом)", async () => {
    await withTenant(A.tenant, async (tx) => {
      expect((await tx.store.updateMany({ where: { id: B.store }, data: { name: "hacked" } })).count).toBe(0);
      expect((await tx.user.updateMany({ data: { fullName: "hacked" } })).count).toBe(1); // только своя строка
      expect((await tx.tenant.updateMany({ where: { id: B.tenant }, data: { name: "hacked" } })).count).toBe(0);
      expect((await tx.product.updateMany({ where: { id: B.product }, data: { name: "hacked" } })).count).toBe(0);
      expect((await tx.category.updateMany({ where: { id: B.category }, data: { name: "hacked" } })).count).toBe(0);
    });
    const prod = await owner.query("SELECT name FROM products WHERE id = $1", [B.product]);
    expect(prod.rows[0].name).toBe("B product");
    const { rows } = await owner.query("SELECT name FROM stores WHERE id = $1", [B.store]);
    expect(rows[0].name).toBe("B store");
    const users = await owner.query("SELECT full_name FROM users WHERE id = $1", [B.user]);
    expect(users.rows[0].full_name).toBe("B");
  });

  it("A не удаляет данные B (ни по id, ни пакетом)", async () => {
    await withTenant(A.tenant, async (tx) => {
      expect((await tx.session.deleteMany({ where: { id: B.session } })).count).toBe(0);
      expect((await tx.session.deleteMany({})).count).toBe(1); // только своя
      expect((await tx.store.deleteMany({ where: { id: B.store } })).count).toBe(0);
      expect((await tx.barcode.deleteMany({ where: { id: B.barcode } })).count).toBe(0);
      expect((await tx.product.deleteMany({ where: { id: B.product } })).count).toBe(0);
    });
    const left = await owner.query(
      "SELECT (SELECT count(*) FROM barcodes WHERE id = $1) b, (SELECT count(*) FROM products WHERE id = $2) p",
      [B.barcode, B.product],
    );
    expect(left.rows[0]).toEqual({ b: "1", p: "1" });
    const { rows } = await owner.query(
      "SELECT (SELECT count(*) FROM sessions WHERE id = $1) s, (SELECT count(*) FROM stores WHERE id = $2) st",
      [B.session, B.store],
    );
    expect(rows[0]).toEqual({ s: "1", st: "1" });
  });

  it("A не создаёт строки от имени B", async () => {
    await expect(
      withTenant(A.tenant, (tx) => tx.store.create({ data: { tenantId: B.tenant, name: "forged" } })),
    ).rejects.toThrow();
    const { rows } = await owner.query("SELECT count(*) c FROM stores WHERE name = 'forged'");
    expect(rows[0].c).toBe("0");
  });

  it("без контекста tenant приложение не видит ничего", async () => {
    expect(await prisma.store.findMany()).toEqual([]);
    expect(await prisma.user.findMany()).toEqual([]);
    expect(await prisma.session.findMany()).toEqual([]);
    expect(await prisma.tenant.findMany()).toEqual([]);
    expect(await prisma.unit.findMany()).toEqual([]);
    expect(await prisma.category.findMany()).toEqual([]);
    expect(await prisma.product.findMany()).toEqual([]);
    expect(await prisma.barcode.findMany()).toEqual([]);
  });

  it("контекст не протекает после транзакции (пул соединений)", async () => {
    await withTenant(A.tenant, (tx) => tx.store.findMany());
    for (let i = 0; i < 5; i++) expect(await prisma.store.findMany()).toEqual([]);
  });

  it("при ошибке в транзакции контекст тоже сбрасывается", async () => {
    await expect(
      withTenant(A.tenant, async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await prisma.store.findMany()).toEqual([]);
  });

  it("withTenant отвергает не-UUID", async () => {
    await expect(withTenant("1' OR '1'='1", async () => 1)).rejects.toThrow("invalid tenantId");
  });
});
