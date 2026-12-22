-- Пробный период нового магазина — 3 дня (решение владельца 29.11.2026, было 14), константа TRIAL_DAYS в src/lib/plans.ts.
-- Плюс индекс sale_items_package_id_idx удаляется здесь, ПОСЛЕ 20261129090000_sale_item_packages, где он создаётся
-- (в schema.prisma его нет). Миграция 20261128144926 идёт раньше по имени и на чистой базе падала на DROP INDEX.
DROP INDEX IF EXISTS "sale_items_package_id_idx";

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
    VALUES (v_tenant, 'TRIAL', now() + interval '3 days', now(), now() + interval '3 days', 3, now());
    RETURN QUERY SELECT v_tenant, v_store, v_user;
END
$$;
