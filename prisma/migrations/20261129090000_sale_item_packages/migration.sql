-- Продажа упаковкой (F1b шаг 1, D89). В строке чека qty, unit_price и cost_at_sale — за проданную единицу
-- (упаковку или штуку); unit_qty — сколько базовых единиц в ней, склад списывает qty × unit_qty.
-- Существующие строки — штуки: unit_qty = 1.
ALTER TABLE "sale_items" ADD COLUMN "package_id" UUID;
ALTER TABLE "sale_items" ADD COLUMN "package_name" TEXT;
ALTER TABLE "sale_items" ADD COLUMN "unit_qty" DECIMAL(14,3) NOT NULL DEFAULT 1;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_unit_qty_check" CHECK ("unit_qty" >= 1);
-- Удаление упаковки не трогает проданные чеки: ссылка обнуляется, название и количество остаются.
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_package_id_fkey"
    FOREIGN KEY ("package_id") REFERENCES "product_packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "sale_items_package_id_idx" ON "sale_items"("package_id");

ALTER TABLE "refund_items" ADD COLUMN "unit_qty" DECIMAL(14,3) NOT NULL DEFAULT 1;
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_unit_qty_check" CHECK ("unit_qty" >= 1);
