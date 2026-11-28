-- Ручная цена на кассе (G3, D90). Кассиру разрешение даёт владелец (как возвраты); владелец и администратор могут всегда.
ALTER TABLE "users" ADD COLUMN "price_override_allowed" BOOLEAN NOT NULL DEFAULT false;

-- Каталожная цена строки, если цену изменили вручную; unit_price — фактическая цена продажи.
ALTER TABLE "sale_items" ADD COLUMN "catalog_price" DECIMAL(14,2);
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_catalog_price_nonneg" CHECK ("catalog_price" IS NULL OR "catalog_price" >= 0);

-- Мгновенное уведомление «ручная цена»: включено по умолчанию у новых и существующих получателей (D90: все изменения видны в Telegram).
ALTER TABLE "notification_recipients" ALTER COLUMN "event_types" SET DEFAULT ARRAY['refund', 'shift_open', 'low_stock', 'price_change', 'manual_price']::TEXT[];
UPDATE "notification_recipients" SET "event_types" = array_append("event_types", 'manual_price') WHERE NOT ('manual_price' = ANY("event_types"));
