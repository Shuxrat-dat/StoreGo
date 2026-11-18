-- Мгновенные уведомления бота (этап 4): возврат, открытие смены, товар закончился / ниже минимума, смена цены.
-- Событие кладётся в ту же очередь notification_outbox через снимок daily_reports с видом EVENT. Таких снимков за день
-- может быть много, поэтому уникальность «магазин + дата + вид + время» (частичный индекс 20261029090000_shift_reports)
-- на EVENT не распространяется. Отдельный выключатель каждого вида — колонка event_types у получателя (по умолчанию все включены).

ALTER TABLE "daily_reports" DROP CONSTRAINT "daily_reports_kind_v";
ALTER TABLE "daily_reports"
    ADD CONSTRAINT "daily_reports_kind_v" CHECK ("kind" IN ('SHIFT_CLOSE', 'DAILY', 'WEEKLY', 'MORNING', 'MORNING_BUY', 'EVENT'));

DROP INDEX "daily_reports_store_id_report_date_kind_slot_minutes_key";
CREATE UNIQUE INDEX "daily_reports_store_id_report_date_kind_slot_minutes_key"
    ON "daily_reports"("store_id", "report_date", "kind", "slot_minutes")
    WHERE "kind" NOT IN ('SHIFT_CLOSE', 'EVENT');

ALTER TABLE "notification_recipients"
    ADD COLUMN "event_types" TEXT[] NOT NULL DEFAULT ARRAY['refund', 'shift_open', 'low_stock', 'price_change']::text[];

-- Бот: настройки привязки этого чата теперь включают мгновенные уведомления.
DROP FUNCTION telegram_chat_settings(bigint, uuid);
CREATE FUNCTION telegram_chat_settings(p_chat_id bigint, p_user_id uuid)
RETURNS TABLE (
    out_report_types text[], out_schedule_mode text, out_send_minutes integer, out_weekly_day integer, out_morning_enabled boolean,
    out_event_types text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT r.report_types, r.schedule_mode, r.send_minutes::integer, r.weekly_day::integer, r.morning_enabled, r.event_types
    FROM notification_recipients r
    WHERE r.chat_id = p_chat_id AND r.user_id = p_user_id
$$;

DROP FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer, boolean);
CREATE FUNCTION telegram_chat_settings_save(
    p_chat_id bigint, p_user_id uuid, p_types text[], p_mode text, p_minutes integer, p_weekly_day integer, p_morning boolean,
    p_events text[]
)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH changed AS (
        UPDATE notification_recipients
        SET report_types = COALESCE(p_types, report_types),
            schedule_mode = COALESCE(p_mode, schedule_mode),
            send_minutes = COALESCE(p_minutes, send_minutes::integer)::smallint,
            weekly_day = COALESCE(p_weekly_day, weekly_day::integer)::smallint,
            morning_enabled = COALESCE(p_morning, morning_enabled),
            event_types = COALESCE(p_events, event_types),
            updated_at = now()
        WHERE chat_id = p_chat_id AND user_id = p_user_id
        RETURNING 1
    )
    SELECT count(*)::integer FROM changed
$$;

REVOKE ALL ON FUNCTION telegram_chat_settings(bigint, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer, boolean, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION telegram_chat_settings(bigint, uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer, boolean, text[]) TO pos_app;
