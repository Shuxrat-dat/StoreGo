-- DropIndex
DROP INDEX IF EXISTS "sale_items_package_id_idx";

-- AddForeignKey
ALTER TABLE "coin_booster_products" ADD CONSTRAINT "coin_booster_products_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
