-- Журнал действий (T15, FR-05): вход, смена цены, приход, смена, продажа, возврат, копия чека.
-- Только дописывается: правка и удаление строк запрещены роли приложения. Пароли и токены в details не пишутся (проверяет приложение).
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" UUID,
    "details" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "audit_log_action_check" CHECK (length(btrim("action")) BETWEEN 1 AND 64),
    CONSTRAINT "audit_log_entity_check" CHECK (length(btrim("entity")) BETWEEN 1 AND 64)
);
CREATE INDEX "audit_log_tenant_id_created_at_idx" ON "audit_log"("tenant_id", "created_at" DESC);
CREATE INDEX "audit_log_tenant_id_user_id_created_at_idx" ON "audit_log"("tenant_id", "user_id", "created_at" DESC);
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_tenant_id_fkey"
    FOREIGN KEY ("user_id", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "audit_log" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- Журнал не правится и не удаляется (как возвраты и журнал монет).
REVOKE UPDATE, DELETE ON "audit_log" FROM pos_app;
