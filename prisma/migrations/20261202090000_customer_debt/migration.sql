-- Насия: продажа в долг (H1, D91). Долг — способ оплаты DEBT рядом с наличными, картой и монетами; нужен клиент в чеке.
-- Остаток долга хранится в customers.debt_balance и меняется только вместе со строкой журнала customer_debt_ledger.
ALTER TYPE "payment_method" ADD VALUE IF NOT EXISTS 'DEBT';

-- Кассиру продажу в долг разрешает владелец (как возвраты и ручную цену); владелец и администратор могут всегда.
ALTER TABLE "users" ADD COLUMN "debt_allowed" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "customers" ADD COLUMN "debt_balance" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "customers" ADD CONSTRAINT "customers_debt_balance_check" CHECK ("debt_balance" >= 0);

-- Погашение долга: принимается на кассе в открытой смене; наличные входят в ожидаемую сумму при закрытии смены.
-- client_uuid создаётся на кассе: повторная отправка не создаёт второе погашение.
CREATE TABLE "debt_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "client_uuid" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "debt_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "debt_payments_method_check" CHECK ("method" IN ('CASH', 'CARD')),
    CONSTRAINT "debt_payments_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "debt_payments_id_tenant_id_key" ON "debt_payments"("id", "tenant_id");
CREATE UNIQUE INDEX "debt_payments_tenant_id_client_uuid_key" ON "debt_payments"("tenant_id", "client_uuid");
CREATE INDEX "debt_payments_shift_id_idx" ON "debt_payments"("shift_id");
CREATE INDEX "debt_payments_customer_id_created_at_idx" ON "debt_payments"("customer_id", "created_at");
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_shift_id_tenant_id_fkey"
    FOREIGN KEY ("shift_id", "tenant_id") REFERENCES "shifts"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_customer_id_tenant_id_fkey"
    FOREIGN KEY ("customer_id", "tenant_id") REFERENCES "customers"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "debt_payments" ADD CONSTRAINT "debt_payments_created_by_tenant_id_fkey"
    FOREIGN KEY ("created_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Журнал долга: только добавление. Знак: + долг вырос (SALE — покупка в долг), - долг уменьшился (PAYMENT — погашение,
-- REFUND — возврат товара из чека в долг).
CREATE TABLE "customer_debt_ledger" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "sale_id" UUID,
    "refund_id" UUID,
    "debt_payment_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_debt_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customer_debt_ledger_type_check" CHECK (
        ("type" = 'SALE' AND "amount" > 0 AND "sale_id" IS NOT NULL) OR
        ("type" = 'PAYMENT' AND "amount" < 0 AND "debt_payment_id" IS NOT NULL) OR
        ("type" = 'REFUND' AND "amount" < 0 AND "refund_id" IS NOT NULL)
    )
);
CREATE INDEX "customer_debt_ledger_customer_id_created_at_idx" ON "customer_debt_ledger"("customer_id", "created_at");
CREATE INDEX "customer_debt_ledger_sale_id_idx" ON "customer_debt_ledger"("sale_id");
ALTER TABLE "customer_debt_ledger" ADD CONSTRAINT "customer_debt_ledger_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_debt_ledger" ADD CONSTRAINT "customer_debt_ledger_customer_id_tenant_id_fkey"
    FOREIGN KEY ("customer_id", "tenant_id") REFERENCES "customers"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_debt_ledger" ADD CONSTRAINT "customer_debt_ledger_sale_id_tenant_id_fkey"
    FOREIGN KEY ("sale_id", "tenant_id") REFERENCES "sales"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_debt_ledger" ADD CONSTRAINT "customer_debt_ledger_refund_id_fkey"
    FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_debt_ledger" ADD CONSTRAINT "customer_debt_ledger_debt_payment_id_tenant_id_fkey"
    FOREIGN KEY ("debt_payment_id", "tenant_id") REFERENCES "debt_payments"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "debt_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "debt_payments" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "customer_debt_ledger" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customer_debt_ledger" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Погашения и журнал долга не правятся и не удаляются (как возвраты и журнал монет).
REVOKE UPDATE, DELETE ON "debt_payments" FROM pos_app;
REVOKE UPDATE, DELETE ON "customer_debt_ledger" FROM pos_app;
