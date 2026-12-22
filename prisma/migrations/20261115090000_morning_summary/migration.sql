-- Утренняя сводка (бот StoreGo Reports, расширение, этап 3a): ежедневно в 09:00 по Ташкенту итоги вчерашнего дня.
-- Отдельный выключатель получателя (morning_enabled, по умолчанию включено: решение владельца) не зависит от режима вечернего
-- отчёта (DAILY / WEEKLY / SHIFT_CLOSE). Новые виды отчёта: MORNING (сводка) и MORNING_BUY (закупка, этап 3b).
-- Уникальность снимка «магазин + дата + вид + время» (частичный индекс 20261029090000_shift_reports) действует и для них.

ALTER TABLE "daily_reports" DROP CONSTRAINT "daily_reports_kind_v";
ALTER TABLE "daily_reports"
    ADD CONSTRAINT "daily_reports_kind_v" CHECK ("kind" IN ('SHIFT_CLOSE', 'DAILY', 'WEEKLY', 'MORNING', 'MORNING_BUY'));

ALTER TABLE "notification_recipients" ADD COLUMN "morning_enabled" BOOLEAN NOT NULL DEFAULT true;

-- Бот: настройки привязки этого чата теперь включают выключатель утренней сводки (меняется состав колонок - функция пересоздаётся).
DROP FUNCTION telegram_chat_settings(bigint, uuid);
CREATE FUNCTION telegram_chat_settings(p_chat_id bigint, p_user_id uuid)
RETURNS TABLE (out_report_types text[], out_schedule_mode text, out_send_minutes integer, out_weekly_day integer, out_morning_enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT r.report_types, r.schedule_mode, r.send_minutes::integer, r.weekly_day::integer, r.morning_enabled
    FROM notification_recipients r
    WHERE r.chat_id = p_chat_id AND r.user_id = p_user_id
$$;

DROP FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer);
CREATE FUNCTION telegram_chat_settings_save(
    p_chat_id bigint, p_user_id uuid, p_types text[], p_mode text, p_minutes integer, p_weekly_day integer, p_morning boolean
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
            updated_at = now()
        WHERE chat_id = p_chat_id AND user_id = p_user_id
        RETURNING 1
    )
    SELECT count(*)::integer FROM changed
$$;

-- Получатели планировщика: вечерние отчёты (DAILY / WEEKLY) и/или утренняя сводка.
DROP FUNCTION notify_schedule_candidates();
CREATE FUNCTION notify_schedule_candidates()
RETURNS TABLE (
    out_tenant_id uuid,
    out_store_id uuid,
    out_store_name text,
    out_user_id uuid,
    out_role text,
    out_mode text,
    out_send_minutes integer,
    out_weekly_day integer,
    out_morning boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT r.tenant_id, u.store_id, s.name, r.user_id, u.role::text, r.schedule_mode, r.send_minutes::integer, r.weekly_day::integer,
           r.morning_enabled
    FROM notification_recipients r
    JOIN users u ON u.id = r.user_id AND u.tenant_id = r.tenant_id
    JOIN stores s ON s.id = u.store_id AND s.tenant_id = u.tenant_id
    WHERE r.chat_id IS NOT NULL AND r.enabled AND u.is_active AND u.role <> 'CASHIER'
      AND (r.schedule_mode IN ('DAILY', 'WEEKLY') OR r.morning_enabled)
    ORDER BY r.tenant_id, u.store_id, r.user_id
$$;

REVOKE ALL ON FUNCTION telegram_chat_settings(bigint, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION notify_schedule_candidates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION telegram_chat_settings(bigint, uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_chat_settings_save(bigint, uuid, text[], text, integer, integer, boolean) TO pos_app;
GRANT EXECUTE ON FUNCTION notify_schedule_candidates() TO pos_app;
