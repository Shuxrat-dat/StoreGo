-- Ревизия (инвентаризация, H2, D93). Документ ревизии магазина: весь магазин или одна категория.
-- Пока ревизия черновик (DRAFT), касса работает: у каждой строки хранится учётный остаток на момент подсчёта (book_qty),
-- поэтому продажи во время пересчёта не превращаются в ложную недостачу. Проведение (POSTED) меняет остаток на разницу
-- counted_qty − book_qty движением ADJUST; проведённая и отменённая ревизии не меняются.
CREATE TABLE "stocktakes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    -- NULL — весь магазин.
    "category_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by" UUID,
    "closed_at" TIMESTAMPTZ(3),
    -- Итоги проведения по себестоимости: недостача (≥ 0) и излишек (≥ 0).
    "shortage_cost" DECIMAL(14,2),
    "surplus_cost" DECIMAL(14,2),

    CONSTRAINT "stocktakes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stocktakes_status_check" CHECK ("status" IN ('DRAFT', 'POSTED', 'CANCELLED')),
    CONSTRAINT "stocktakes_closed_check" CHECK (("status" = 'DRAFT') = ("closed_at" IS NULL)),
    CONSTRAINT "stocktakes_costs_check" CHECK (("shortage_cost" IS NULL OR "shortage_cost" >= 0) AND ("surplus_cost" IS NULL OR "surplus_cost" >= 0))
);
CREATE UNIQUE INDEX "stocktakes_id_tenant_id_key" ON "stocktakes"("id", "tenant_id");
CREATE UNIQUE INDEX "stocktakes_tenant_id_number_key" ON "stocktakes"("tenant_id", "number");
-- Одна открытая ревизия на магазин.
CREATE UNIQUE INDEX "stocktakes_one_draft_per_store" ON "stocktakes"("store_id") WHERE "status" = 'DRAFT';
CREATE INDEX "stocktakes_store_id_created_at_idx" ON "stocktakes"("store_id", "created_at");
ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_category_id_tenant_id_fkey"
    FOREIGN KEY ("category_id", "tenant_id") REFERENCES "categories"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_created_by_tenant_id_fkey"
    FOREIGN KEY ("created_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_closed_by_tenant_id_fkey"
    FOREIGN KEY ("closed_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Строка ревизии: одна на товар. Повторный подсчёт до проведения заменяет количество и учётный остаток на момент подсчёта.
CREATE TABLE "stocktake_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "stocktake_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "book_qty" DECIMAL(14,3) NOT NULL,
    "counted_qty" DECIMAL(14,3) NOT NULL,
    "counted_by" UUID NOT NULL,
    "counted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Себестоимость единицы на момент проведения (средняя); до проведения NULL.
    "unit_cost" DECIMAL(14,2),

    CONSTRAINT "stocktake_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stocktake_items_counted_check" CHECK ("counted_qty" >= 0)
);
CREATE UNIQUE INDEX "stocktake_items_stocktake_id_product_id_key" ON "stocktake_items"("stocktake_id", "product_id");
ALTER TABLE "stocktake_items" ADD CONSTRAINT "stocktake_items_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stocktake_items" ADD CONSTRAINT "stocktake_items_stocktake_id_tenant_id_fkey"
    FOREIGN KEY ("stocktake_id", "tenant_id") REFERENCES "stocktakes"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stocktake_items" ADD CONSTRAINT "stocktake_items_product_id_tenant_id_fkey"
    FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stocktake_items" ADD CONSTRAINT "stocktake_items_counted_by_tenant_id_fkey"
    FOREIGN KEY ("counted_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Вторая защита (первая — в сервисе): проведённая или отменённая ревизия и её строки не меняются.
-- При проведении строки получают unit_cost в той же транзакции до смены статуса, поэтому проверяется статус «до».
CREATE FUNCTION stocktake_closed_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'stocktakes' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'stocktake % is closed', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM stocktakes s WHERE s.id = COALESCE(NEW.stocktake_id, OLD.stocktake_id) AND s.status <> 'DRAFT') THEN
    RAISE EXCEPTION 'stocktake is closed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER stocktakes_closed_guard BEFORE UPDATE ON "stocktakes" FOR EACH ROW EXECUTE FUNCTION stocktake_closed_guard();
CREATE TRIGGER stocktake_items_closed_guard BEFORE INSERT OR UPDATE OR DELETE ON "stocktake_items" FOR EACH ROW EXECUTE FUNCTION stocktake_closed_guard();

-- RLS (правило D25)
ALTER TABLE "stocktakes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stocktakes" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "stocktake_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stocktake_items" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
-- Документы ревизии не удаляются (отмена — статус CANCELLED); строки черновика удалять можно.
REVOKE DELETE ON "stocktakes" FROM pos_app;

-- Мгновенное уведомление «итог ревизии» владельцу и администратору: включено по умолчанию у новых и существующих получателей
-- (ответ владельца на Q72).
ALTER TABLE "notification_recipients" ALTER COLUMN "event_types" SET DEFAULT ARRAY['refund', 'shift_open', 'low_stock', 'price_change', 'manual_price', 'stocktake']::TEXT[];
UPDATE "notification_recipients" SET "event_types" = array_append("event_types", 'stocktake') WHERE NOT ('stocktake' = ANY("event_types"));
