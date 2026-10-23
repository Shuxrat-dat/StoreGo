-- Настройки отчётов получателя (бот StoreGo Reports, этап 2): какие блоки получать, режим и время отправки.
-- Время всегда по Asia/Tashkent. Эти поля только хранятся: по времени и режиму отправку начинает вести
-- планировщик (этап 3); выбор блоков действует уже сейчас. Значения по умолчанию: ежедневно в 22:00, воскресенье для недельного.

ALTER TABLE "notification_recipients"
    ADD COLUMN "report_types" TEXT[] NOT NULL DEFAULT ARRAY['sales', 'payments', 'refunds', 'low_stock'],
    ADD COLUMN "schedule_mode" TEXT NOT NULL DEFAULT 'DAILY',
    ADD COLUMN "send_minutes" SMALLINT NOT NULL DEFAULT 1320,
    ADD COLUMN "weekly_day" SMALLINT NOT NULL DEFAULT 7;

ALTER TABLE "notification_recipients"
    ADD CONSTRAINT "notification_recipients_report_types_v"
        CHECK (cardinality("report_types") >= 1 AND "report_types" <@ ARRAY['sales', 'payments', 'refunds', 'low_stock']),
    ADD CONSTRAINT "notification_recipients_schedule_mode_v" CHECK ("schedule_mode" IN ('DAILY', 'WEEKLY', 'SHIFT_CLOSE')),
    ADD CONSTRAINT "notification_recipients_send_minutes_v" CHECK ("send_minutes" BETWEEN 0 AND 1439 AND "send_minutes" % 5 = 0),
    ADD CONSTRAINT "notification_recipients_weekly_day_v" CHECK ("weekly_day" BETWEEN 1 AND 7);

-- Бот: настройки конкретной привязки этого чата. Чужие привязки не отдаются.
CREATE FUNCTION telegram_chat_settings(p_chat_id bigint, p_user_id uuid)
RETURNS TABLE (out_report_types text[], out_schedule_mode text, out_send_minutes integer, out_weekly_day integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT r.report_types, r.schedule_mode, r.send_minutes::integer, r.weekly_day::integer
    FROM notification_recipients r
    WHERE r.chat_id = p_chat_id AND r.user_id = p_user_id
$$;

-- Бот: сохранение настроек привязки этого чата. NULL — оставить как есть. Возвращает число изменённых строк (0 — привязка не этого чата).
CREATE FUNCTION telegram_chat_settings_save(
    p_chat_id bigint, p_user_id uuid, p_types text[], p_mode text, p_minutes integer, p_weekly_day integer
)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH changed AS (
        UPDATE notification_recipients
        SET report_types = COALESCE(p_types, report_types),
            schedule_mode = COALESCE(p_mode, schedule_mode),
            send_minutes = COALESCE(p_minutes, send_minutes::integer)::smallint,
            weekly_day = COALESCE(p_weekly_day, weekly_day::integer)::smallint,
            updated_at = now()
        WHERE chat_id = p_chat_id AND user_id = p_user_id
        RETURNING 1
    )
    SELECT count(*)::integer FROM changed
$$;

REVOKE ALL ON FUNCTION telegram_chat_settings(bigint, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION telegram_chat_settings(bigint, uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer) TO pos_app;
