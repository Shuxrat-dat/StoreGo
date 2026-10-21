-- Минимальный остаток товара (умный склад, этап А). 0 — не контролировать.
ALTER TABLE "products" ADD COLUMN "min_stock" DECIMAL(14,3) NOT NULL DEFAULT 0;
ALTER TABLE "products" ADD CONSTRAINT "products_min_stock_nonneg" CHECK ("min_stock" >= 0);
