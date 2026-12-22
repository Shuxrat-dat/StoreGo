-- Долг перед поставщиками (H4, D95). У прихода — неоплаченная часть (debt_amount) и срок оплаты (due_date).
-- Долг поставщику в магазине = сумма debt_amount его приходов − сумма оплат ему. Оплата гасит сначала самые старые приходы.
ALTER TABLE "purchases" ADD COLUMN "debt_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "purchases" ADD COLUMN "due_date" DATE;
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_debt_check" CHECK ("debt_amount" >= 0);
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_debt_supplier_check" CHECK ("debt_amount" = 0 OR "supplier_id" IS NOT NULL);
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_due_date_check" CHECK ("due_date" IS NULL OR "debt_amount" > 0);

-- Оплата поставщику: из кассы (наличные смены уменьшаются, нужна открытая смена) или не из кассы (свои деньги, банк).
CREATE TABLE "supplier_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "client_uuid" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "source" TEXT NOT NULL,
    "shift_id" UUID,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_payments_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "supplier_payments_source_check" CHECK ("source" IN ('CASH_REGISTER', 'OUTSIDE')),
    CONSTRAINT "supplier_payments_shift_check" CHECK (("source" = 'CASH_REGISTER') = ("shift_id" IS NOT NULL))
);
CREATE UNIQUE INDEX "supplier_payments_tenant_id_client_uuid_key" ON "supplier_payments"("tenant_id", "client_uuid");
CREATE INDEX "supplier_payments_supplier_id_created_at_idx" ON "supplier_payments"("supplier_id", "created_at");
CREATE INDEX "supplier_payments_shift_id_idx" ON "supplier_payments"("shift_id");
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_tenant_id_fkey"
    FOREIGN KEY ("supplier_id", "tenant_id") REFERENCES "suppliers"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_shift_id_tenant_id_fkey"
    FOREIGN KEY ("shift_id", "tenant_id") REFERENCES "shifts"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_created_by_tenant_id_fkey"
    FOREIGN KEY ("created_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "supplier_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_payments" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
REVOKE UPDATE, DELETE ON "supplier_payments" FROM pos_app;
