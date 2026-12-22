-- Возвраты (T12b): отдельный неизменяемый документ. Проведённый чек не меняется (CLAUDE.md, D12).
-- Правило D25: tenant_id + RLS. Приложению запрещены UPDATE и DELETE (как у чеков).

-- Разрешение на возвраты для кассира (владелец и администратор могут всегда). Выдаёт только владелец.
ALTER TABLE "users" ADD COLUMN "refund_allowed" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "refunds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    -- Смена, в которой оформлен возврат (наличные возврата уменьшают ожидаемую сумму ЭТОЙ смены).
    "shift_id" UUID NOT NULL,
    "client_uuid" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "fiscal_status" TEXT NOT NULL DEFAULT 'NOT_FISCAL',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refunds_total_pos" CHECK ("total" > 0),
    CONSTRAINT "refunds_reason_len" CHECK (char_length("reason") BETWEEN 3 AND 200),
    CONSTRAINT "refunds_fiscal_status_valid" CHECK ("fiscal_status" IN ('NOT_FISCAL'))
);
CREATE UNIQUE INDEX "refunds_tenant_id_client_uuid_key" ON "refunds"("tenant_id", "client_uuid");
CREATE UNIQUE INDEX "refunds_tenant_id_number_key" ON "refunds"("tenant_id", "number");
CREATE UNIQUE INDEX "refunds_id_tenant_id_key" ON "refunds"("id", "tenant_id");
CREATE INDEX "refunds_sale_id_idx" ON "refunds"("sale_id");
CREATE INDEX "refunds_shift_id_idx" ON "refunds"("shift_id");
CREATE INDEX "refunds_tenant_id_created_at_idx" ON "refunds"("tenant_id", "created_at");
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_sale_id_tenant_id_fkey"
    FOREIGN KEY ("sale_id", "tenant_id") REFERENCES "sales"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_shift_id_tenant_id_fkey"
    FOREIGN KEY ("shift_id", "tenant_id") REFERENCES "shifts"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_created_by_tenant_id_fkey"
    FOREIGN KEY ("created_by", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "refund_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "sale_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "unit_price" DECIMAL(14,2) NOT NULL,
    -- Себестоимость из исходной продажи: по ней товар возвращается на склад (средняя себестоимость не пересчитывается).
    "cost_at_sale" DECIMAL(14,2) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "refund_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refund_items_qty_pos" CHECK ("qty" > 0),
    CONSTRAINT "refund_items_amounts_nonneg" CHECK ("unit_price" >= 0 AND "cost_at_sale" >= 0 AND "line_total" >= 0)
);
CREATE INDEX "refund_items_refund_id_idx" ON "refund_items"("refund_id");
CREATE INDEX "refund_items_sale_item_id_idx" ON "refund_items"("sale_item_id");
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_refund_id_tenant_id_fkey"
    FOREIGN KEY ("refund_id", "tenant_id") REFERENCES "refunds"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_sale_item_id_fkey"
    FOREIGN KEY ("sale_item_id") REFERENCES "sale_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_product_id_tenant_id_fkey"
    FOREIGN KEY ("product_id", "tenant_id") REFERENCES "products"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "refund_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "method" "payment_method" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "refund_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refund_payments_amount_pos" CHECK ("amount" > 0)
);
CREATE INDEX "refund_payments_refund_id_idx" ON "refund_payments"("refund_id");
ALTER TABLE "refund_payments" ADD CONSTRAINT "refund_payments_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refund_payments" ADD CONSTRAINT "refund_payments_refund_id_tenant_id_fkey"
    FOREIGN KEY ("refund_id", "tenant_id") REFERENCES "refunds"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "refunds" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "refunds" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "refund_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "refund_items" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "refund_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "refund_payments" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Документ возврата не редактируется и не удаляется.
REVOKE UPDATE, DELETE ON "refunds", "refund_items", "refund_payments" FROM pos_app;

-- Защита на уровне БД от превышения проданного: количество и сумма по позиции чека не могут быть возвращены
-- больше проданного, даже если приложение ошибётся. Блокировка по позиции чека делает проверку безопасной
-- при параллельных возвратах.
CREATE FUNCTION refund_items_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_qty numeric;
    v_amount numeric;
    v_product uuid;
    v_done_qty numeric;
    v_done_amount numeric;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('refund_item:' || NEW.sale_item_id::text));
    SELECT si.qty, si.line_total, si.product_id INTO v_qty, v_amount, v_product
    FROM sale_items si WHERE si.id = NEW.sale_item_id AND si.tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'REFUND_ITEM_NOT_FOUND';
    END IF;
    IF v_product <> NEW.product_id THEN
        RAISE EXCEPTION 'REFUND_ITEM_PRODUCT_MISMATCH';
    END IF;
    SELECT COALESCE(sum(r.qty), 0), COALESCE(sum(r.line_total), 0) INTO v_done_qty, v_done_amount
    FROM refund_items r WHERE r.sale_item_id = NEW.sale_item_id;
    IF v_done_qty + NEW.qty > v_qty OR v_done_amount + NEW.line_total > v_amount THEN
        RAISE EXCEPTION 'REFUND_EXCEEDS_SOLD';
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER refund_items_check BEFORE INSERT ON "refund_items"
    FOR EACH ROW EXECUTE FUNCTION refund_items_check();
