-- Telegram-уведомления (умный склад, этап Б): ежедневный отчёт после первого закрытия смены за день.
-- Таблицы магазина: tenant_id + RLS (правило D25). Межмагазинные операции рабочего процесса
-- (выбор сообщений к отправке, привязка чата, смещение опроса) — только через функции SECURITY DEFINER.

CREATE TABLE "notification_recipients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "chat_id" BIGINT,
    "locale" TEXT NOT NULL DEFAULT 'ru',
    "linked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_recipients_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_recipients_locale_v" CHECK ("locale" IN ('ru', 'uz-Latn'))
);
CREATE UNIQUE INDEX "notification_recipients_user_id_key" ON "notification_recipients"("user_id");
CREATE UNIQUE INDEX "notification_recipients_id_tenant_id_key" ON "notification_recipients"("id", "tenant_id");
CREATE UNIQUE INDEX "notification_recipients_tenant_id_chat_id_key" ON "notification_recipients"("tenant_id", "chat_id");
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_recipients" ADD CONSTRAINT "notification_recipients_user_id_tenant_id_fkey"
    FOREIGN KEY ("user_id", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "telegram_link_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "telegram_link_codes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_link_codes_code_hash_key" ON "telegram_link_codes"("code_hash");
CREATE INDEX "telegram_link_codes_user_id_idx" ON "telegram_link_codes"("user_id");
ALTER TABLE "telegram_link_codes" ADD CONSTRAINT "telegram_link_codes_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "telegram_link_codes" ADD CONSTRAINT "telegram_link_codes_user_id_tenant_id_fkey"
    FOREIGN KEY ("user_id", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Снимок ежедневного отчёта: один на магазин и дату (дата по открытию смены, Asia/Tashkent).
CREATE TABLE "daily_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "report_date" DATE NOT NULL,
    "shift_id" UUID,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_reports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "daily_reports_store_id_report_date_key" ON "daily_reports"("store_id", "report_date");
CREATE UNIQUE INDEX "daily_reports_id_tenant_id_key" ON "daily_reports"("id", "tenant_id");
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "daily_reports" ADD CONSTRAINT "daily_reports_store_id_tenant_id_fkey"
    FOREIGN KEY ("store_id", "tenant_id") REFERENCES "stores"("id", "tenant_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Очередь отправки: по сообщению на получателя отчёта.
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_outbox_status_v" CHECK ("status" IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'CANCELLED')),
    CONSTRAINT "notification_outbox_attempts_nonneg" CHECK ("attempts" >= 0),
    CONSTRAINT "notification_outbox_error_len" CHECK ("last_error" IS NULL OR char_length("last_error") <= 300)
);
CREATE UNIQUE INDEX "notification_outbox_report_id_user_id_key" ON "notification_outbox"("report_id", "user_id");
CREATE INDEX "notification_outbox_status_next_attempt_at_idx" ON "notification_outbox"("status", "next_attempt_at");
CREATE INDEX "notification_outbox_tenant_id_created_at_idx" ON "notification_outbox"("tenant_id", "created_at");
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_report_id_tenant_id_fkey"
    FOREIGN KEY ("report_id", "tenant_id") REFERENCES "daily_reports"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_user_id_tenant_id_fkey"
    FOREIGN KEY ("user_id", "tenant_id") REFERENCES "users"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Смещение опроса Telegram (getUpdates): одна строка, без данных магазинов.
CREATE TABLE "telegram_poll_state" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "last_update_id" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "telegram_poll_state_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "telegram_poll_state_single" CHECK ("id" = 1)
);
INSERT INTO "telegram_poll_state" ("id", "last_update_id") VALUES (1, 0);
ALTER TABLE "telegram_poll_state" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "telegram_poll_state" FROM pos_app;

-- RLS (правило D25)
ALTER TABLE "notification_recipients" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_recipients" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "telegram_link_codes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "telegram_link_codes" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "daily_reports" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "daily_reports" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "notification_outbox" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_outbox" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

-- ---------------------------------------------------------------------------
-- Функции для рабочего процесса (по всем магазинам). Вызывать может только pos_app.
-- ---------------------------------------------------------------------------

-- Забирает готовые сообщения: PENDING, срок наступил, и зависшие SENDING. SKIP LOCKED: два процесса не берут одно.
CREATE FUNCTION notify_claim_due(p_limit integer)
RETURNS TABLE (outbox_id uuid, tenant_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH due AS (
        SELECT o.id FROM notification_outbox o
        WHERE (o.status = 'PENDING' AND o.next_attempt_at <= now())
           OR (o.status = 'SENDING' AND o.locked_until <= now())
        ORDER BY o.next_attempt_at
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE notification_outbox o
    SET status = 'SENDING', locked_until = now() + interval '5 minutes', attempts = o.attempts + 1, updated_at = now()
    FROM due WHERE o.id = due.id
    RETURNING o.id, o.tenant_id
$$;

-- Закрытые за последние 2 дня смены, по датам которых отчёта ещё нет (страховка, если постановка не прошла).
CREATE FUNCTION notify_unreported_shifts(p_limit integer)
RETURNS TABLE (tenant_id uuid, shift_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT DISTINCT ON (r.store_id, ((s.opened_at AT TIME ZONE 'Asia/Tashkent')::date)) s.tenant_id, s.id
    FROM shifts s
    JOIN registers r ON r.id = s.register_id AND r.tenant_id = s.tenant_id
    WHERE s.closed_at IS NOT NULL AND s.closed_at > now() - interval '2 days'
      AND NOT EXISTS (
          SELECT 1 FROM daily_reports d
          WHERE d.store_id = r.store_id AND d.report_date = (s.opened_at AT TIME ZONE 'Asia/Tashkent')::date
      )
    ORDER BY r.store_id, ((s.opened_at AT TIME ZONE 'Asia/Tashkent')::date), s.closed_at
    LIMIT p_limit
$$;

-- Привязка чата по одноразовому коду из бота. Не находит или не подходит — пустой результат.
-- Кассиру привязка недоступна; кладовщику только при выданном разрешении (enabled).
CREATE FUNCTION telegram_link_confirm(p_code_hash text, p_chat_id bigint)
RETURNS TABLE (out_user_id uuid, out_full_name text, out_locale text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_code uuid;
    v_tenant uuid;
    v_user uuid;
    v_role "role";
    v_active boolean;
    v_name text;
    v_enabled boolean;
    v_locale text;
BEGIN
    SELECT c.id, c.tenant_id, c.user_id INTO v_code, v_tenant, v_user
    FROM telegram_link_codes c
    WHERE c.code_hash = p_code_hash AND c.used_at IS NULL AND c.expires_at > now()
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT u.role, u.is_active, u.full_name INTO v_role, v_active, v_name
    FROM users u WHERE u.id = v_user AND u.tenant_id = v_tenant;
    IF NOT FOUND OR NOT v_active OR v_role = 'CASHIER' THEN
        RETURN;
    END IF;

    SELECT r.enabled INTO v_enabled FROM notification_recipients r WHERE r.user_id = v_user;
    IF v_role = 'STOREKEEPER' AND (NOT FOUND OR NOT v_enabled) THEN
        RETURN;
    END IF;

    IF EXISTS (
        SELECT 1 FROM notification_recipients r
        WHERE r.tenant_id = v_tenant AND r.chat_id = p_chat_id AND r.user_id <> v_user
    ) THEN
        RAISE EXCEPTION 'CHAT_TAKEN';
    END IF;

    UPDATE telegram_link_codes SET used_at = now() WHERE id = v_code;
    INSERT INTO notification_recipients (tenant_id, user_id, chat_id, linked_at, updated_at)
    VALUES (v_tenant, v_user, p_chat_id, now(), now())
    ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, linked_at = now(), updated_at = now()
    RETURNING notification_recipients.locale INTO v_locale;

    RETURN QUERY SELECT v_user, v_name, v_locale;
END
$$;

CREATE FUNCTION telegram_poll_offset()
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT last_update_id FROM telegram_poll_state WHERE id = 1
$$;

CREATE FUNCTION telegram_poll_save(p_last bigint)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    UPDATE telegram_poll_state SET last_update_id = GREATEST(last_update_id, p_last) WHERE id = 1
$$;

REVOKE ALL ON FUNCTION notify_claim_due(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION notify_unreported_shifts(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_link_confirm(text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_poll_offset() FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_poll_save(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_claim_due(integer) TO pos_app;
GRANT EXECUTE ON FUNCTION notify_unreported_shifts(integer) TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_link_confirm(text, bigint) TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_poll_offset() TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_poll_save(bigint) TO pos_app;
