-- Тарифы магазина (T7b, D67): START / BUSINESS / PRO. Новый магазин получает START; старые магазины без тарифа тоже START.
UPDATE "tenants" SET "plan" = 'START' WHERE "plan" IS NULL OR "plan" NOT IN ('START', 'BUSINESS', 'PRO');
ALTER TABLE "tenants" ALTER COLUMN "plan" SET DEFAULT 'START';
ALTER TABLE "tenants" ALTER COLUMN "plan" SET NOT NULL;
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_check" CHECK ("plan" IN ('START', 'BUSINESS', 'PRO'));
