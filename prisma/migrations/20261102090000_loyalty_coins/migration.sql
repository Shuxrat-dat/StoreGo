-- Монеты клиентов (K2a, D69): 1 монета = 1 сум, целые числа. Монеты — способ оплаты COINS рядом с наличными и картой.
-- Баланс хранится в customers.coins_balance и меняется только вместе со строкой журнала coin_ledger в одной транзакции.
ALTER TYPE "payment_method" ADD VALUE IF NOT EXISTS 'COINS';

ALTER TABLE "customers" ADD COLUMN "coins_balance" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "customers" ADD CONSTRAINT "customers_coins_balance_check" CHECK ("coins_balance" >= 0);

-- Настройки магазина (одна строка на магазин). Пока владелец не настроил, строки нет: всё выключено (0).
CREATE TABLE "loyalty_settings" (
    "tenant_id" UUID NOT NULL,
    "accrual_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "max_redeem_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "welcome_coins" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loyalty_settings_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "loyalty_settings_accrual_check" CHECK ("accrual_percent" >= 0 AND "accrual_percent" <= 100),
    CONSTRAINT "loyalty_settings_redeem_check" CHECK ("max_redeem_percent" >= 0 AND "max_redeem_percent" <= 100),
    CONSTRAINT "loyalty_settings_welcome_check" CHECK ("welcome_coins" >= 0 AND "welcome_coins" <= 10000000)
);
ALTER TABLE "loyalty_settings" ADD CONSTRAINT "loyalty_settings_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Журнал монет: только добавление (знак: + начислено, - списано). Тип: ACCRUAL, REDEEM, WELCOME, REFUND_RETURN, REFUND_REVERSAL, ADJUST.
CREATE TABLE "coin_ledger" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "sale_id" UUID,
    "refund_id" UUID,
    "note" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coin_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "coin_ledger_type_check" CHECK ("type" IN ('ACCRUAL', 'REDEEM', 'WELCOME', 'REFUND_RETURN', 'REFUND_REVERSAL', 'ADJUST')),
    CONSTRAINT "coin_ledger_amount_check" CHECK ("amount" <> 0),
    CONSTRAINT "coin_ledger_note_check" CHECK ("type" <> 'ADJUST' OR ("note" IS NOT NULL AND length(btrim("note")) >= 3))
);
CREATE INDEX "coin_ledger_customer_id_created_at_idx" ON "coin_ledger"("customer_id", "created_at");
CREATE INDEX "coin_ledger_sale_id_idx" ON "coin_ledger"("sale_id");
ALTER TABLE "coin_ledger" ADD CONSTRAINT "coin_ledger_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "coin_ledger" ADD CONSTRAINT "coin_ledger_customer_id_tenant_id_fkey"
    FOREIGN KEY ("customer_id", "tenant_id") REFERENCES "customers"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "coin_ledger" ADD CONSTRAINT "coin_ledger_sale_id_tenant_id_fkey"
    FOREIGN KEY ("sale_id", "tenant_id") REFERENCES "sales"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "coin_ledger" ADD CONSTRAINT "coin_ledger_refund_id_fkey"
    FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "loyalty_settings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_settings" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "coin_ledger" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "coin_ledger" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Журнал не правится и не удаляется (как возвраты).
REVOKE UPDATE, DELETE ON "coin_ledger" FROM pos_app;
