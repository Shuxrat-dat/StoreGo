-- Ускорители монет (K2b, D70): «×2 монеты на выбранные товары» в датах с ... по ... включительно (по времени Ташкента).
-- Ускоритель не удаляется: его выключают или он истекает по дате, история начислений остаётся понятной.
CREATE TABLE "coin_boosters" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "multiplier" DECIMAL(3,1) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "coin_boosters_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "coin_boosters_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 100),
    CONSTRAINT "coin_boosters_multiplier_check" CHECK ("multiplier" >= 1.1 AND "multiplier" <= 10.0),
    CONSTRAINT "coin_boosters_dates_check" CHECK ("ends_on" >= "starts_on")
);
CREATE UNIQUE INDEX "coin_boosters_id_tenant_id_key" ON "coin_boosters"("id", "tenant_id");
CREATE INDEX "coin_boosters_tenant_id_starts_on_ends_on_idx" ON "coin_boosters"("tenant_id", "starts_on", "ends_on");
ALTER TABLE "coin_boosters" ADD CONSTRAINT "coin_boosters_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "coin_booster_products" (
    "booster_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,

    CONSTRAINT "coin_booster_products_pkey" PRIMARY KEY ("booster_id", "product_id")
);
CREATE INDEX "coin_booster_products_tenant_id_product_id_idx" ON "coin_booster_products"("tenant_id", "product_id");
ALTER TABLE "coin_booster_products" ADD CONSTRAINT "coin_booster_products_booster_id_tenant_id_fkey"
    FOREIGN KEY ("booster_id", "tenant_id") REFERENCES "coin_boosters"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "coin_booster_products" ADD CONSTRAINT "coin_booster_products_product_id_tenant_id_fkey"
    FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "coin_boosters" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "coin_boosters" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "coin_booster_products" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "coin_booster_products" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
