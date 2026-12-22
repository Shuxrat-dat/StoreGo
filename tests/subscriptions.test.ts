import { Client } from "pg";
import { AppError } from "@/lib/errors";
import { GRACE_DAYS, PLAN_PRICES, TRIAL_DAYS } from "@/lib/plans";
import {
  assertSubscriptionNotBlocked,
  getSubscriptionDetails,
  getSubscriptionPaymentHistory,
} from "@/modules/subscriptions/service";
import {
  listTenants,
  recordTenantPayment,
  setTenantSubscriptionStatus,
} from "@/modules/platform/tenants";
import { getTestUrls } from "./test-env.cjs";

const { ownerUrl } = getTestUrls();
let db: Client;
let adminTokenHash: string;

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
  await db.query(`DELETE FROM users WHERE login LIKE 'sub_%'`);
  await db.query(
    `DELETE FROM platform_audit WHERE admin_id IN (SELECT id FROM platform_admins WHERE login = 'sub_test_admin@storego.test')`
  );
  await db.query(
    `DELETE FROM platform_sessions WHERE admin_id IN (SELECT id FROM platform_admins WHERE login = 'sub_test_admin@storego.test')`
  );
  await db.query(`DELETE FROM platform_admins WHERE login = 'sub_test_admin@storego.test'`);

  // Создаём тестового админа продукта для проверки admin_ функций
  const adminRes = await db.query(
    `INSERT INTO platform_admins (login, password_hash, full_name, is_active, updated_at)
     VALUES ('sub_test_admin@storego.test', 'x', 'Admin', true, now())
     RETURNING id`
  );
  const adminId = adminRes.rows[0].id;

  const sessionRes = await db.query(
    `INSERT INTO platform_sessions (admin_id, token_hash, expires_at)
     VALUES ($1, 'sub_test_admin_token_hash', now() + interval '1 day')
     RETURNING token_hash`,
    [adminId]
  );
  adminTokenHash = sessionRes.rows[0].token_hash;
});

afterAll(async () => {
  await db.query(
    `DELETE FROM platform_audit WHERE admin_id IN (SELECT id FROM platform_admins WHERE login = 'sub_test_admin@storego.test')`
  );
  await db.query(
    `DELETE FROM platform_sessions WHERE admin_id IN (SELECT id FROM platform_admins WHERE login = 'sub_test_admin@storego.test')`
  );
  await db.query(`DELETE FROM platform_admins WHERE login = 'sub_test_admin@storego.test'`);
  await db.end();
});

describe("Цены и параметры подписок", () => {
  it("цены тарифов: START 100 000, BUSINESS 200 000, PRO 400 000 сум", () => {
    expect(PLAN_PRICES.START).toBe(100_000);
    expect(PLAN_PRICES.BUSINESS).toBe(200_000);
    expect(PLAN_PRICES.PRO).toBe(400_000);
  });

  it("пробный период 3 дня, grace period 3 дня", () => {
    expect(TRIAL_DAYS).toBe(3);
    expect(GRACE_DAYS).toBe(3);
  });
});

describe("Жизненный цикл подписки магазина", () => {
  let tenantId: string;

  beforeEach(async () => {
    const id = Math.random().toString(36).slice(2, 8);
    const res = await db.query(
      `SELECT * FROM auth_register_tenant('Sub Shop', 'Sub Store', 'sub_${id}@test.uz', 'x', 'Sub Owner')`
    );
    tenantId = res.rows[0].tenant_id;
  });

  afterEach(async () => {
    if (tenantId) {
      await db.query(`DELETE FROM subscription_payments WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM subscriptions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM registers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM units WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM stores WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }
  });

  it("новый магазин автоматически получает подписку со статусом TRIAL на 3 дня", async () => {
    const details = await getSubscriptionDetails(tenantId);
    expect(details).not.toBeNull();
    expect(details?.status).toBe("TRIAL");
    expect(details?.isBlocked).toBe(false);
    expect(details?.daysLeft).toBe(3);
  });

  it("активная подписка не вызывает ошибку блокировки", async () => {
    await expect(assertSubscriptionNotBlocked(tenantId)).resolves.not.toThrow();
  });

  it("при наступлении SUSPENDED assertSubscriptionNotBlocked бросает FORBIDDEN", async () => {
    // Вручную переводим в SUSPENDED
    await db.query(`UPDATE subscriptions SET status = 'SUSPENDED' WHERE tenant_id = $1`, [tenantId]);

    const details = await getSubscriptionDetails(tenantId);
    expect(details?.isBlocked).toBe(true);

    await expect(assertSubscriptionNotBlocked(tenantId)).rejects.toThrow(AppError);
  });

  it("администратор может записать оплату, переводя магазин в ACTIVE и продлевая срок", async () => {
    // Имитируем вызов с фиктивным токеном, переопределяя hashToken в тесте через прямой вызов SQL-функции
    const payRes = await db.query(
      `SELECT * FROM admin_subscription_record_payment(
        $1, $2::uuid, 100000, 'TRANSFER', 1, 'Оплата через Payme'
      )`,
      [adminTokenHash, tenantId]
    );

    expect(payRes.rows.length).toBe(1);
    expect(payRes.rows[0].status).toBe("ACTIVE");

    // Проверяем статус через сервис
    const details = await getSubscriptionDetails(tenantId);
    expect(details?.status).toBe("ACTIVE");
    expect(details?.isBlocked).toBe(false);

    // Проверяем историю оплат
    const history = await getSubscriptionPaymentHistory(tenantId);
    expect(history.length).toBe(1);
    expect(history[0].amount).toBe("100000");
    expect(history[0].method).toBe("TRANSFER");
    expect(history[0].note).toBe("Оплата через Payme");
  });

  it("администратор может вручную приостановить и возобновить подписку", async () => {
    // Приостановка
    await db.query(
      `SELECT * FROM admin_subscription_set_status($1, $2::uuid, 'SUSPENDED')`,
      [adminTokenHash, tenantId]
    );
    let details = await getSubscriptionDetails(tenantId);
    expect(details?.isBlocked).toBe(true);

    // Возобновление
    await db.query(
      `SELECT * FROM admin_subscription_set_status($1, $2::uuid, 'ACTIVE')`,
      [adminTokenHash, tenantId]
    );
    details = await getSubscriptionDetails(tenantId);
    expect(details?.isBlocked).toBe(false);
  });
});
