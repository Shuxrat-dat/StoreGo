-- Код товара на весах (PLU, T23 шаг 1б): по нему касса находит товар при скане весовой этикетки.
-- Хранится без ведущих нулей (на этикетке PLU идёт с нулями: 000123 и 123 — один и тот же код); только у весовых товаров (проверяет сервис).
ALTER TABLE "products" ADD COLUMN "plu" TEXT;
ALTER TABLE "products" ADD CONSTRAINT "products_plu_check" CHECK ("plu" IS NULL OR "plu" ~ '^[1-9][0-9]{0,7}$');
CREATE UNIQUE INDEX "products_tenant_id_plu_key" ON "products" ("tenant_id", "plu") WHERE "plu" IS NOT NULL;
