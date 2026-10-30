-- Настройки оборудования магазина (E1, D71): чековый принтер выбирается в разделе «Оборудование», а не файлом .env.
-- Одна строка на магазин и вид устройства; config — настройки как JSON (проверяются приложением). Нет строки — работает .env.
CREATE TABLE "device_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "device_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "device_settings_kind_check" CHECK ("kind" IN ('RECEIPT_PRINTER'))
);
CREATE UNIQUE INDEX "device_settings_store_id_kind_key" ON "device_settings"("store_id", "kind");
CREATE INDEX "device_settings_tenant_id_idx" ON "device_settings"("tenant_id");
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "device_settings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "device_settings" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
