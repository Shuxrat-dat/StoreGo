-- CreateTable subscriptions
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TRIAL',
    "trial_ends_at" TIMESTAMPTZ(3),
    "current_period_start" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "current_period_end" TIMESTAMPTZ(3) NOT NULL,
    "grace_days" SMALLINT NOT NULL DEFAULT 3,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable subscription_payments
CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'UZS',
    "method" TEXT NOT NULL,
    "period_start" TIMESTAMPTZ(3) NOT NULL,
    "period_end" TIMESTAMPTZ(3) NOT NULL,
    "recorded_by" UUID NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_tenant_id_key" ON "subscriptions"("tenant_id");

-- CreateIndex
CREATE INDEX "subscription_payments_tenant_id_created_at_idx" ON "subscription_payments"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_payments_subscription_id_period_start_idx" ON "subscription_payments"("subscription_id", "period_start");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subscriptions" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "subscription_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subscription_payments" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Заполняем подписками все существующие магазины
INSERT INTO "subscriptions" ("tenant_id", "status", "trial_ends_at", "current_period_start", "current_period_end", "grace_days", "updated_at")
SELECT id, 'ACTIVE', NULL, now(), now() + interval '30 days', 3, now()
FROM "tenants"
WHERE id NOT IN (SELECT "tenant_id" FROM "subscriptions");

-- Обновление auth_register_tenant: создание подписки (14 дней trial) при регистрации магазина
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
    INSERT INTO subscriptions (tenant_id, status, trial_ends_at, current_period_start, current_period_end, grace_days, updated_at)
    VALUES (v_tenant, 'TRIAL', now() + interval '14 days', now(), now() + interval '14 days', 3, now());
    RETURN QUERY SELECT v_tenant, v_store, v_user;
END
$$;

-- Обновление admin_tenants_list с информацией о подписке
DROP FUNCTION IF EXISTS admin_tenants_list(text, text, integer, integer);

CREATE FUNCTION admin_tenants_list(p_token_hash text, p_pattern text, p_limit integer, p_offset integer)
RETURNS TABLE (
    id uuid, name text, plan text, status text, store_name text, owner_login text, owner_name text,
    staff_count integer, register_count integer, created_at timestamptz,
    subscription_status text, subscription_end timestamptz,
    total bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY
    SELECT t.id, t.name, t.plan, t.status,
           (SELECT s.name FROM stores s WHERE s.tenant_id = t.id ORDER BY s.created_at LIMIT 1),
           (SELECT u.login FROM users u WHERE u.tenant_id = t.id AND u.role = 'OWNER' ORDER BY u.created_at LIMIT 1),
           (SELECT u.full_name FROM users u WHERE u.tenant_id = t.id AND u.role = 'OWNER' ORDER BY u.created_at LIMIT 1),
           (SELECT count(*)::integer FROM users u WHERE u.tenant_id = t.id AND u.is_active),
           (SELECT count(*)::integer FROM registers r WHERE r.tenant_id = t.id),
           t.created_at,
           COALESCE((SELECT sub.status FROM subscriptions sub WHERE sub.tenant_id = t.id), 'TRIAL') AS subscription_status,
           (SELECT sub.current_period_end FROM subscriptions sub WHERE sub.tenant_id = t.id) AS subscription_end,
           count(*) OVER () AS total
    FROM tenants t
    WHERE p_pattern IS NULL
       OR t.name ILIKE p_pattern ESCAPE '\'
       OR EXISTS (SELECT 1 FROM stores s WHERE s.tenant_id = t.id AND s.name ILIKE p_pattern ESCAPE '\')
       OR EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = t.id AND u.role = 'OWNER' AND u.login ILIKE p_pattern ESCAPE '\')
    ORDER BY t.created_at DESC, t.id
    LIMIT p_limit OFFSET p_offset;
END
$$;

REVOKE ALL ON FUNCTION admin_tenants_list(text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_tenants_list(text, text, integer, integer) TO pos_app;

-- Функция записи оплаты администратором
CREATE OR REPLACE FUNCTION admin_subscription_record_payment(
    p_token_hash text, p_tenant_id uuid, p_amount numeric, p_method text, p_months integer, p_note text
)
RETURNS TABLE (subscription_id uuid, status text, period_start timestamptz, period_end timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_admin uuid;
    v_sub uuid;
    v_cur_end timestamptz;
    v_start timestamptz;
    v_new_end timestamptz;
    v_now timestamptz := now();
BEGIN
    v_admin := admin_require(p_token_hash);
    IF p_amount <= 0 OR p_months < 1 THEN
        RAISE EXCEPTION 'SUBSCRIPTION_PAYMENT_INVALID';
    END IF;
    SELECT s.id, s.current_period_end INTO v_sub, v_cur_end
    FROM subscriptions s WHERE s.tenant_id = p_tenant_id FOR UPDATE;

    IF NOT FOUND THEN
        v_start := v_now;
        v_new_end := v_now + (p_months || ' months')::interval;
        INSERT INTO subscriptions (tenant_id, status, current_period_start, current_period_end, grace_days, updated_at)
        VALUES (p_tenant_id, 'ACTIVE', v_start, v_new_end, 3, v_now)
        RETURNING id INTO v_sub;
    ELSE
        IF v_cur_end > v_now THEN
            v_start := v_cur_end;
        ELSE
            v_start := v_now;
        END IF;
        v_new_end := v_start + (p_months || ' months')::interval;
        UPDATE subscriptions
        SET status = 'ACTIVE', current_period_start = v_start, current_period_end = v_new_end, updated_at = v_now
        WHERE id = v_sub;
    END IF;

    INSERT INTO subscription_payments (tenant_id, subscription_id, amount, currency, method, period_start, period_end, recorded_by, note, created_at)
    VALUES (p_tenant_id, v_sub, p_amount, 'UZS', p_method, v_start, v_new_end, v_admin, COALESCE(p_note, ''), v_now);

    INSERT INTO platform_audit (admin_id, action, detail)
    VALUES (v_admin, 'subscription_payment', jsonb_build_object(
        'tenantId', p_tenant_id, 'amount', p_amount, 'method', p_method, 'months', p_months, 'periodEnd', v_new_end
    ));

    RETURN QUERY SELECT v_sub, 'ACTIVE'::text, v_start, v_new_end;
END
$$;

REVOKE ALL ON FUNCTION admin_subscription_record_payment(text, uuid, numeric, text, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_subscription_record_payment(text, uuid, numeric, text, integer, text) TO pos_app;

-- Функция изменения статуса подписки администратором
CREATE OR REPLACE FUNCTION admin_subscription_set_status(p_token_hash text, p_tenant_id uuid, p_status text)
RETURNS TABLE (subscription_id uuid, status text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_admin uuid;
    v_sub uuid;
BEGIN
    v_admin := admin_require(p_token_hash);
    IF p_status NOT IN ('ACTIVE', 'SUSPENDED', 'CANCELLED') THEN
        RAISE EXCEPTION 'SUBSCRIPTION_STATUS_INVALID';
    END IF;
    SELECT s.id INTO v_sub FROM subscriptions s WHERE s.tenant_id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'TENANT_NOT_FOUND';
    END IF;
    UPDATE subscriptions SET status = p_status, updated_at = now() WHERE id = v_sub;
    INSERT INTO platform_audit (admin_id, action, detail)
    VALUES (v_admin, 'subscription_status', jsonb_build_object('tenantId', p_tenant_id, 'status', p_status));
    RETURN QUERY SELECT v_sub, p_status;
END
$$;

REVOKE ALL ON FUNCTION admin_subscription_set_status(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_subscription_set_status(text, uuid, text) TO pos_app;
