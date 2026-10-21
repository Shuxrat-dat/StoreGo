-- Row-Level Security: приложение (pos_app) видит и меняет только строки своего tenant.
-- Контекст задаётся в транзакции: set_config('app.tenant_id', '<uuid>', true) (см. withTenant).
-- Без контекста app_tenant_id() = NULL, политики ничего не пропускают.
--
-- ENABLE без FORCE: владелец схемы (pos) обходит RLS — на этом держатся миграции, seed
-- и SQL-функции SECURITY DEFINER для входа/регистрации (там магазин ещё неизвестен).
-- pos_app — не владелец и без BYPASSRLS, политики на него действуют всегда.

CREATE FUNCTION app_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

GRANT EXECUTE ON FUNCTION app_tenant_id() TO pos_app;

ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "tenants" TO pos_app
    USING ("id" = app_tenant_id()) WITH CHECK ("id" = app_tenant_id());

ALTER TABLE "stores" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stores" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "users" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sessions" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
