-- Администраторы продукта (этап 3). Отдельная личность: не пользователи магазинов, без tenant_id.
-- У роли pos_app нет прав на эти таблицы: всё идёт через функции SECURITY DEFINER,
-- которые сами проверяют сессию администратора (по хэшу токена).

CREATE TABLE "platform_admins" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "login" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_admins_login_fmt" CHECK ("login" = lower("login") AND char_length("login") BETWEEN 3 AND 100),
    CONSTRAINT "platform_admins_name_len" CHECK (char_length("full_name") BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "platform_admins_login_key" ON "platform_admins"("login");

CREATE TABLE "platform_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admin_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_sessions_token_hash_key" ON "platform_sessions"("token_hash");
CREATE INDEX "platform_sessions_admin_id_idx" ON "platform_sessions"("admin_id");
ALTER TABLE "platform_sessions" ADD CONSTRAINT "platform_sessions_admin_id_fkey"
    FOREIGN KEY ("admin_id") REFERENCES "platform_admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "platform_login_attempts" (
    "login" TEXT NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_login_attempts_pkey" PRIMARY KEY ("login")
);

-- Журнал действий администраторов (вход, изменение заявок).
CREATE TABLE "platform_audit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "admin_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "lead_id" UUID,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_audit_admin_id_created_at_idx" ON "platform_audit"("admin_id", "created_at");
CREATE INDEX "platform_audit_lead_id_idx" ON "platform_audit"("lead_id");
ALTER TABLE "platform_audit" ADD CONSTRAINT "platform_audit_admin_id_fkey"
    FOREIGN KEY ("admin_id") REFERENCES "platform_admins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Заявки: заметка администратора и кто обработал.
ALTER TABLE "leads"
    ADD COLUMN "admin_note" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "handled_by" UUID,
    ADD COLUMN "handled_at" TIMESTAMPTZ(3);
ALTER TABLE "leads" ADD CONSTRAINT "leads_admin_note_len" CHECK (char_length("admin_note") <= 2000);
ALTER TABLE "leads" ADD CONSTRAINT "leads_handled_by_fkey"
    FOREIGN KEY ("handled_by") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RLS без политик и REVOKE: pos_app не видит строки и не имеет прав на таблицы.
ALTER TABLE "platform_admins" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_login_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_audit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "platform_admins", "platform_sessions", "platform_login_attempts", "platform_audit" FROM pos_app;

-- ---------------------------------------------------------------------------
-- Вход и сессия администратора
-- ---------------------------------------------------------------------------

CREATE FUNCTION admin_find_for_login(p_login text)
RETURNS TABLE (admin_id uuid, password_hash text, full_name text, is_active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT a.id, a.password_hash, a.full_name, a.is_active
    FROM platform_admins a WHERE a.login = p_login
$$;

CREATE FUNCTION admin_login_lock(p_login text)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT t.locked_until FROM platform_login_attempts t WHERE t.login = p_login
$$;

-- Атомарно: +1 неудача; на p_max-й — блокировка на p_minutes минут и сброс счётчика.
CREATE FUNCTION admin_record_failed_login(p_login text, p_max integer, p_minutes integer)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO platform_login_attempts (login, failed_count, locked_until, updated_at)
    VALUES (p_login, 1, NULL, now())
    ON CONFLICT (login) DO UPDATE SET
        failed_count = CASE WHEN platform_login_attempts.failed_count + 1 >= p_max THEN 0
                            ELSE platform_login_attempts.failed_count + 1 END,
        locked_until = CASE WHEN platform_login_attempts.failed_count + 1 >= p_max
                            THEN now() + make_interval(mins => p_minutes)
                            ELSE platform_login_attempts.locked_until END,
        updated_at = now()
$$;

CREATE FUNCTION admin_reset_failed_login(p_login text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    DELETE FROM platform_login_attempts WHERE login = p_login
$$;

CREATE FUNCTION admin_start_session(p_admin_id uuid, p_token_hash text, p_expires_at timestamptz)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    DELETE FROM platform_sessions WHERE admin_id = p_admin_id AND expires_at <= now();
    INSERT INTO platform_sessions (admin_id, token_hash, expires_at) VALUES (p_admin_id, p_token_hash, p_expires_at);
    INSERT INTO platform_audit (admin_id, action) VALUES (p_admin_id, 'login');
END
$$;

CREATE FUNCTION admin_lookup_session(p_token_hash text)
RETURNS TABLE (admin_id uuid, login text, full_name text, expires_at timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH s AS (
        UPDATE platform_sessions SET last_seen_at = now()
        WHERE platform_sessions.token_hash = p_token_hash AND platform_sessions.expires_at > now()
        AND EXISTS (SELECT 1 FROM platform_admins a WHERE a.id = platform_sessions.admin_id AND a.is_active)
        RETURNING platform_sessions.admin_id AS sid_admin, platform_sessions.expires_at AS sid_expires
    )
    SELECT s.sid_admin, a.login, a.full_name, s.sid_expires
    FROM s JOIN platform_admins a ON a.id = s.sid_admin
$$;

CREATE FUNCTION admin_logout(p_token_hash text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    DELETE FROM platform_sessions WHERE token_hash = p_token_hash
$$;

-- Внутренняя проверка сессии для функций ниже. pos_app вызывать её не может.
CREATE FUNCTION admin_require(p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
    v_admin uuid;
BEGIN
    SELECT s.admin_id INTO v_admin
    FROM platform_sessions s JOIN platform_admins a ON a.id = s.admin_id
    WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND a.is_active;
    IF v_admin IS NULL THEN
        RAISE EXCEPTION 'ADMIN_UNAUTHENTICATED';
    END IF;
    RETURN v_admin;
END
$$;

-- ---------------------------------------------------------------------------
-- Заявки (только для администратора с действующей сессией)
-- ---------------------------------------------------------------------------

CREATE FUNCTION admin_leads_list(p_token_hash text, p_status text, p_pattern text, p_limit integer, p_offset integer)
RETURNS TABLE (
    id uuid, name text, phone text, store_name text, city text, products_range text, comment text,
    intent text, plan text, status text, admin_note text, handled_at timestamptz, created_at timestamptz,
    total bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY
    SELECT l.id, l.name, l.phone, l.store_name, l.city, l.products_range, l.comment,
           l.intent, l.plan, l.status, l.admin_note, l.handled_at, l.created_at,
           count(*) OVER () AS total
    FROM leads l
    WHERE (p_status IS NULL OR l.status = p_status)
      AND (p_pattern IS NULL
           OR l.name ILIKE p_pattern ESCAPE '\'
           OR l.phone ILIKE p_pattern ESCAPE '\'
           OR l.store_name ILIKE p_pattern ESCAPE '\'
           OR l.city ILIKE p_pattern ESCAPE '\')
    ORDER BY l.created_at DESC, l.id
    LIMIT p_limit OFFSET p_offset;
END
$$;

CREATE FUNCTION admin_leads_counts(p_token_hash text)
RETURNS TABLE (status text, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY SELECT l.status, count(*) FROM leads l GROUP BY l.status;
END
$$;

-- Смена статуса и заметки. Переходы вручную: NEW <-> IN_PROGRESS, NEW|IN_PROGRESS -> REJECTED,
-- REJECTED -> NEW. CONNECTED вручную не ставится (его поставит подключение магазина).
CREATE FUNCTION admin_lead_update(p_token_hash text, p_lead_id uuid, p_status text, p_note text)
RETURNS TABLE (
    id uuid, name text, phone text, store_name text, city text, products_range text, comment text,
    intent text, plan text, status text, admin_note text, handled_at timestamptz, created_at timestamptz
)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_admin uuid;
    v_old text;
    v_new text;
BEGIN
    v_admin := admin_require(p_token_hash);

    SELECT l.status INTO v_old FROM leads l WHERE l.id = p_lead_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'LEAD_NOT_FOUND';
    END IF;

    v_new := COALESCE(p_status, v_old);
    IF v_new <> v_old AND (v_old, v_new) NOT IN (
        ('NEW', 'IN_PROGRESS'), ('NEW', 'REJECTED'),
        ('IN_PROGRESS', 'NEW'), ('IN_PROGRESS', 'REJECTED'),
        ('REJECTED', 'NEW')
    ) THEN
        RAISE EXCEPTION 'LEAD_TRANSITION_INVALID';
    END IF;

    BEGIN
        UPDATE leads
        SET status = v_new,
            admin_note = COALESCE(p_note, leads.admin_note),
            handled_by = v_admin,
            handled_at = now(),
            updated_at = now()
        WHERE leads.id = p_lead_id;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'LEAD_PHONE_OPEN';
    END;

    INSERT INTO platform_audit (admin_id, action, lead_id, detail)
    VALUES (v_admin, 'lead.update', p_lead_id,
            jsonb_build_object('from', v_old, 'to', v_new, 'noteChanged', p_note IS NOT NULL));

    RETURN QUERY
    SELECT l.id, l.name, l.phone, l.store_name, l.city, l.products_range, l.comment,
           l.intent, l.plan, l.status, l.admin_note, l.handled_at, l.created_at
    FROM leads l WHERE l.id = p_lead_id;
END
$$;

-- Права: pos_app вызывает только функции для приложения; admin_require недоступна.
REVOKE ALL ON FUNCTION admin_find_for_login(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_login_lock(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_record_failed_login(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_reset_failed_login(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_start_session(uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_lookup_session(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_logout(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_require(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_leads_list(text, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_leads_counts(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_lead_update(text, uuid, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION admin_find_for_login(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_login_lock(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_record_failed_login(text, integer, integer) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_reset_failed_login(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_start_session(uuid, text, timestamptz) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_lookup_session(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_logout(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_leads_list(text, text, text, integer, integer) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_leads_counts(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_lead_update(text, uuid, text, text) TO pos_app;
