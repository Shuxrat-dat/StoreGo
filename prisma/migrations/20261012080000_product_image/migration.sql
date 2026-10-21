-- AlterTable
ALTER TABLE "products" ADD COLUMN "image_url" TEXT;

-- Только локальные файлы из public/products: без внешних ссылок и выхода из каталога.
ALTER TABLE "products" ADD CONSTRAINT "products_image_url_local"
    CHECK ("image_url" IS NULL OR "image_url" ~ '^/products/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$');
