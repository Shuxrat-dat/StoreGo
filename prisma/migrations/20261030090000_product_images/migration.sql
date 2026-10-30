-- Фото товаров, загруженные владельцем (T28, D65). Хранятся в БД (bytea), чтобы попадать в ночную копию pg_dump
-- вместе с остальными данными и не зависеть от папки установки. Одно фото на товар; при замене строка
-- удаляется и создаётся новая (новый id = новый адрес, кэш браузера не мешает).
CREATE TABLE "product_images" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "content_type" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_images_content_type_check" CHECK ("content_type" = 'image/webp'),
    CONSTRAINT "product_images_byte_size_check" CHECK ("byte_size" > 0 AND "byte_size" = octet_length("data"))
);

CREATE UNIQUE INDEX "product_images_product_id_tenant_id_key" ON "product_images"("product_id", "tenant_id");
CREATE INDEX "product_images_tenant_id_idx" ON "product_images"("tenant_id");

ALTER TABLE "product_images" ADD CONSTRAINT "product_images_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_tenant_id_fkey"
    FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "product_images" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_images" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Адрес фото: демо-файл из public/products или загруженное фото /api/v1/product-images/<uuid>.
ALTER TABLE "products" DROP CONSTRAINT "products_image_url_local";
ALTER TABLE "products" ADD CONSTRAINT "products_image_url_local"
    CHECK ("image_url" IS NULL
        OR "image_url" ~ '^/products/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$'
        OR "image_url" ~ '^/api/v1/product-images/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
