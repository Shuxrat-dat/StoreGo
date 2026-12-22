-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "allows_fraction" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category_id" UUID,
    "unit_id" UUID NOT NULL,
    "is_weighed" BOOLEAN NOT NULL DEFAULT false,
    "sale_price" DECIMAL(14,2) NOT NULL,
    "avg_cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "barcodes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "barcodes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "units_tenant_id_code_key" ON "units"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "units_id_tenant_id_key" ON "units"("id", "tenant_id");

-- CreateIndex
CREATE INDEX "categories_tenant_id_idx" ON "categories"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "categories_id_tenant_id_key" ON "categories"("id", "tenant_id");

-- CreateIndex
CREATE INDEX "products_tenant_id_name_idx" ON "products"("tenant_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "products_id_tenant_id_key" ON "products"("id", "tenant_id");

-- CreateIndex
CREATE INDEX "barcodes_product_id_idx" ON "barcodes"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "barcodes_tenant_id_code_key" ON "barcodes"("tenant_id", "code");

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_tenant_id_fkey" FOREIGN KEY ("parent_id", "tenant_id") REFERENCES "categories"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_tenant_id_fkey" FOREIGN KEY ("category_id", "tenant_id") REFERENCES "categories"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_unit_id_tenant_id_fkey" FOREIGN KEY ("unit_id", "tenant_id") REFERENCES "units"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "barcodes" ADD CONSTRAINT "barcodes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "barcodes" ADD CONSTRAINT "barcodes_product_id_tenant_id_fkey" FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Ограничения
-- ---------------------------------------------------------------------------
ALTER TABLE "products" ADD CONSTRAINT "products_sale_price_nonneg" CHECK ("sale_price" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_avg_cost_nonneg" CHECK ("avg_cost" >= 0);

-- ---------------------------------------------------------------------------
-- RLS (правило D25)
-- ---------------------------------------------------------------------------
ALTER TABLE "units" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "units" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "categories" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "products" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "barcodes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "barcodes" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- ---------------------------------------------------------------------------
-- Стартовые единицы: шт (целое), кг и л (дробное). Для существующих магазинов
-- и для новых — через auth_register_tenant.
-- ---------------------------------------------------------------------------
INSERT INTO "units" ("tenant_id", "code", "allows_fraction", "updated_at")
SELECT t."id", u.code, u.frac, now()
FROM "tenants" t CROSS JOIN (VALUES ('pcs', false), ('kg', true), ('l', true)) AS u(code, frac)
ON CONFLICT ("tenant_id", "code") DO NOTHING;

CREATE OR REPLACE FUNCTION auth_register_tenant(
    p_tenant_name text, p_store_name text, p_login text,
    p_password_hash text, p_full_name text
)
RETURNS TABLE (tenant_id uuid, store_id uuid, user_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_tenant uuid; v_store uuid; v_user uuid;
BEGIN
    INSERT INTO tenants (name, updated_at) VALUES (p_tenant_name, now()) RETURNING id INTO v_tenant;
    INSERT INTO stores (tenant_id, name, updated_at) VALUES (v_tenant, p_store_name, now()) RETURNING id INTO v_store;
    INSERT INTO users (tenant_id, login, password_hash, full_name, role, store_id, updated_at)
    VALUES (v_tenant, p_login, p_password_hash, p_full_name, 'OWNER', v_store, now())
    RETURNING id INTO v_user;
    INSERT INTO units (tenant_id, code, allows_fraction, updated_at)
    VALUES (v_tenant, 'pcs', false, now()), (v_tenant, 'kg', true, now()), (v_tenant, 'l', true, now());
    RETURN QUERY SELECT v_tenant, v_store, v_user;
END
$$;
