-- Настройки отчёта о прибыли (T14, D19, D80): владелец решает, видит ли администратор себестоимость и прибыль.
-- Одна строка на организацию; нет строки — не видит (по умолчанию нет).
CREATE TABLE "profit_settings" (
    "tenant_id" UUID NOT NULL,
    "admin_profit_enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "profit_settings_pkey" PRIMARY KEY ("tenant_id")
);
ALTER TABLE "profit_settings" ADD CONSTRAINT "profit_settings_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "profit_settings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "profit_settings" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
