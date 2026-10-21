-- CreateTable
CREATE TABLE "registers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "registers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shifts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "register_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "opening_cash" DECIMAL(14,2) NOT NULL,
    "expected_cash" DECIMAL(14,2),
    "counted_cash" DECIMAL(14,2),

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "registers_tenant_id_idx" ON "registers"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "registers_id_tenant_id_key" ON "registers"("id", "tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "registers_store_id_name_key" ON "registers"("store_id", "name");

-- CreateIndex
CREATE INDEX "shifts_tenant_id_opened_at_idx" ON "shifts"("tenant_id", "opened_at");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_id_tenant_id_key" ON "shifts"("id", "tenant_id");

-- AddForeignKey
ALTER TABLE "registers" ADD CONSTRAINT "registers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registers" ADD CONSTRAINT "registers_store_id_tenant_id_fkey" FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_register_id_tenant_id_fkey" FOREIGN KEY ("register_id", "tenant_id") REFERENCES "registers"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_user_id_tenant_id_fkey" FOREIGN KEY ("user_id", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Ограничения
-- ---------------------------------------------------------------------------
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_opening_cash_nonneg" CHECK ("opening_cash" >= 0);
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_counted_cash_nonneg" CHECK ("counted_cash" IS NULL OR "counted_cash" >= 0);
-- Закрытая смена обязана иметь ожидаемую и пересчитанную суммы; открытая — не иметь.
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_closed_fields" CHECK (
    ("closed_at" IS NULL AND "expected_cash" IS NULL AND "counted_cash" IS NULL)
    OR ("closed_at" IS NOT NULL AND "expected_cash" IS NOT NULL AND "counted_cash" IS NOT NULL)
);

-- На одной кассе и у одного кассира одновременно не больше одной открытой смены.
CREATE UNIQUE INDEX "shifts_one_open_per_register" ON "shifts" ("register_id") WHERE "closed_at" IS NULL;
CREATE UNIQUE INDEX "shifts_one_open_per_user" ON "shifts" ("user_id") WHERE "closed_at" IS NULL;

-- ---------------------------------------------------------------------------
-- RLS (правило D25)
-- ---------------------------------------------------------------------------
ALTER TABLE "registers" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "registers" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "shifts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shifts" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- ---------------------------------------------------------------------------
-- Основная касса «Kassa 1» для существующих и новых магазинов
-- ---------------------------------------------------------------------------
INSERT INTO "registers" ("tenant_id", "store_id", "name", "updated_at")
SELECT s."tenant_id", s."id", 'Kassa 1', now() FROM "stores" s
ON CONFLICT ("store_id", "name") DO NOTHING;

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
    INSERT INTO registers (tenant_id, store_id, name, updated_at) VALUES (v_tenant, v_store, 'Kassa 1', now());
    RETURN QUERY SELECT v_tenant, v_store, v_user;
END
$$;
