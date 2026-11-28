-- Архив товаров (G2, D90): товар с продажами, приходами или движениями склада не удаляется, а уходит в архив
-- вместе с остатком. Архивный товар всегда неактивен (is_active = false) и скрыт из списка товаров.
ALTER TABLE "products" ADD COLUMN "archived_at" TIMESTAMPTZ(3);
ALTER TABLE "products" ADD CONSTRAINT "products_archived_inactive_check" CHECK ("archived_at" IS NULL OR NOT "is_active");
