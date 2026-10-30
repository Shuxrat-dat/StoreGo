-- Клиентская база (K1, D68): имя и телефон; чек можно привязать к клиенту. Клиентов не удаляем: на них ссылаются чеки.
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customers_phone_check" CHECK ("phone" ~ '^\+998[0-9]{9}$'),
    CONSTRAINT "customers_name_check" CHECK (length(btrim("name")) > 0)
);

CREATE UNIQUE INDEX "customers_id_tenant_id_key" ON "customers"("id", "tenant_id");
CREATE UNIQUE INDEX "customers_tenant_id_phone_key" ON "customers"("tenant_id", "phone");
CREATE INDEX "customers_tenant_id_name_idx" ON "customers"("tenant_id", "name");

ALTER TABLE "customers" ADD CONSTRAINT "customers_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customers" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Привязка чека к клиенту (необязательная). Проведённый чек не редактируется, привязка ставится только при создании.
ALTER TABLE "sales" ADD COLUMN "customer_id" UUID;
ALTER TABLE "sales" ADD CONSTRAINT "sales_customer_id_tenant_id_fkey"
    FOREIGN KEY ("customer_id", "tenant_id") REFERENCES "customers"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "sales_tenant_id_customer_id_idx" ON "sales"("tenant_id", "customer_id");
