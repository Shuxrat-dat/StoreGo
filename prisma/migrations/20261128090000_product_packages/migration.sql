-- Фасовки товара (F1 шаг а, D87): упаковка из qty базовых единиц (шт) со своей ценой и штрихкодами.
-- Остаток товара по-прежнему ведётся в базовой единице; продажа упаковкой — шаг F1b.

-- Цена штуки считается от упаковки, если владелец не задал её вручную.
ALTER TABLE "products" ADD COLUMN "sale_price_auto" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "product_packages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "sale_price" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_packages_pkey" PRIMARY KEY ("id"),
    -- Упаковка из одной единицы не имеет смысла: это и есть штука.
    CONSTRAINT "product_packages_qty_check" CHECK ("qty" > 1),
    CONSTRAINT "product_packages_sale_price_nonneg" CHECK ("sale_price" >= 0)
);

CREATE UNIQUE INDEX "product_packages_id_tenant_id_key" ON "product_packages"("id", "tenant_id");
CREATE UNIQUE INDEX "product_packages_id_product_id_tenant_id_key" ON "product_packages"("id", "product_id", "tenant_id");
CREATE INDEX "product_packages_product_id_idx" ON "product_packages"("product_id");

ALTER TABLE "product_packages" ADD CONSTRAINT "product_packages_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_packages" ADD CONSTRAINT "product_packages_product_id_tenant_id_fkey"
    FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Штрихкод упаковки: ключ включает product_id, поэтому штрихкод нельзя привязать к упаковке другого товара.
ALTER TABLE "barcodes" ADD COLUMN "package_id" UUID;
CREATE INDEX "barcodes_package_id_idx" ON "barcodes"("package_id");
ALTER TABLE "barcodes" ADD CONSTRAINT "barcodes_package_id_product_id_tenant_id_fkey"
    FOREIGN KEY ("package_id", "product_id", "tenant_id") REFERENCES "product_packages"("id", "product_id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "product_packages" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_packages" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
