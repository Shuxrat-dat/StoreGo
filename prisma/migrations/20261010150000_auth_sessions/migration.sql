-- users.email -> users.login (email или телефон +998XXXXXXXXX, нормализуется в приложении)
ALTER TABLE "users" RENAME COLUMN "email" TO "login";
ALTER INDEX "users_email_key" RENAME TO "users_login_key";
CREATE UNIQUE INDEX "users_id_tenant_id_key" ON "users"("id", "tenant_id");

CREATE TABLE "sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");
CREATE INDEX "sessions_tenant_id_idx" ON "sessions"("tenant_id");
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_tenant_id_fkey"
    FOREIGN KEY ("user_id", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "login_attempts" (
    "login" TEXT NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("login")
);

-- ---------------------------------------------------------------------------
-- Функции для операций, где магазин ещё неизвестен (вход, проверка сессии,
-- регистрация). Владелец — роль, применяющая миграцию (pos). Вызывать может
-- только pos_app. Приложение не читает users/sessions напрямую для этих целей.
-- ---------------------------------------------------------------------------

CREATE FUNCTION auth_find_user_for_login(p_login text)
RETURNS TABLE (
    user_id uuid, tenant_id uuid, store_id uuid, password_hash text,
    full_name text, role "role", is_active boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT u.id, u.tenant_id, u.store_id, u.password_hash, u.full_name, u.role, u.is_active
    FROM users u WHERE u.login = p_login
$$;

CREATE FUNCTION auth_lookup_session(p_token_hash text)
RETURNS TABLE (
    session_id uuid, user_id uuid, tenant_id uuid, store_id uuid,
    login text, full_name text, role "role", expires_at timestamptz
)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH s AS (
        UPDATE sessions SET last_seen_at = now()
        WHERE token_hash = p_token_hash AND expires_at > now()
        AND EXISTS (SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.is_active)
        RETURNING id, user_id, tenant_id, expires_at
    )
    SELECT s.id, s.user_id, s.tenant_id, u.store_id, u.login, u.full_name, u.role, s.expires_at
    FROM s JOIN users u ON u.id = s.user_id
$$;

CREATE FUNCTION auth_register_tenant(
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
    RETURN QUERY SELECT v_tenant, v_store, v_user;
END
$$;

REVOKE ALL ON FUNCTION auth_find_user_for_login(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_lookup_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_register_tenant(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_find_user_for_login(text) TO pos_app;
GRANT EXECUTE ON FUNCTION auth_lookup_session(text) TO pos_app;
GRANT EXECUTE ON FUNCTION auth_register_tenant(text, text, text, text, text) TO pos_app;
