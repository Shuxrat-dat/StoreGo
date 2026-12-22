-- Списание товара (H3, D94): просрочка, бой и порча, своё потребление, кража, другое. Один документ — один товар.
-- Остаток уменьшается движением WRITE_OFF по средней себестоимости; документ не правится и не удаляется.
CREATE TABLE "write_offs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    -- Создаётся в кабинете: повторная отправка не создаёт второе списание.
    "client_uuid" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    -- Средняя себестоимость единицы в момент списания и сумма потерь (qty × unit_cost).
    "unit_cost" DECIMAL(14,2) NOT NULL,
    "total_cost" DECIMAL(14,2) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "write_offs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "write_offs_qty_check" CHECK ("qty" > 0),
    CONSTRAINT "write_offs_cost_check" CHECK ("unit_cost" >= 0 AND "total_cost" >= 0),
    CONSTRAINT "write_offs_reason_check" CHECK ("reason" IN ('EXPIRED', 'DAMAGED', 'OWN_USE', 'THEFT', 'OTHER')),
    -- Для «Кража» и «Другое» комментарий обязателен (решение D94).
    CONSTRAINT "write_offs_note_check" CHECK ("reason" NOT IN ('THEFT', 'OTHER') OR ("note" IS NOT NULL AND length(btrim("note")) >= 3))
);
CREATE UNIQUE INDEX "write_offs_tenant_id_number_key" ON "write_offs"("tenant_id", "number");
CREATE UNIQUE INDEX "write_offs_tenant_id_client_uuid_key" ON "write_offs"("tenant_id", "client_uuid");
CREATE INDEX "write_offs_store_id_created_at_idx" ON "write_offs"("store_id", "created_at");
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_product_id_tenant_id_fkey"
    FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_created_by_tenant_id_fkey"
    FOREIGN KEY ("created_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "write_offs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "write_offs" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
REVOKE UPDATE, DELETE ON "write_offs" FROM pos_app;

-- Мгновенное уведомление о каждом списании владельцу и администратору (ответ владельца на Q73), включено у всех получателей.
ALTER TABLE "notification_recipients" ALTER COLUMN "event_types" SET DEFAULT ARRAY['refund', 'shift_open', 'low_stock', 'price_change', 'manual_price', 'stocktake', 'write_off']::TEXT[];
UPDATE "notification_recipients" SET "event_types" = array_append("event_types", 'write_off') WHERE NOT ('write_off' = ANY("event_types"));
