-- Отчёты по расписанию (бот StoreGo Reports, этап 3): ежедневные и недельные отчёты в заданное время (Asia/Tashkent).
-- Снимок отчёта теперь различается по виду (SHIFT_CLOSE — после закрытия смены, DAILY, WEEKLY) и времени отправки,
-- поэтому уникальность «магазин + дата» заменена на «магазин + дата + вид + время». Старые отчёты остаются SHIFT_CLOSE.

ALTER TABLE "daily_reports"
    ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'SHIFT_CLOSE',
    ADD COLUMN "slot_minutes" SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN "period_start" DATE;

ALTER TABLE "daily_reports"
    ADD CONSTRAINT "daily_reports_kind_v" CHECK ("kind" IN ('SHIFT_CLOSE', 'DAILY', 'WEEKLY')),
    ADD CONSTRAINT "daily_reports_slot_minutes_v" CHECK ("slot_minutes" BETWEEN 0 AND 1439),
    ADD CONSTRAINT "daily_reports_period_v" CHECK ("period_start" IS NULL OR "period_start" <= "report_date");

DROP INDEX "daily_reports_store_id_report_date_key";
CREATE UNIQUE INDEX "daily_reports_store_id_report_date_kind_slot_minutes_key"
    ON "daily_reports"("store_id", "report_date", "kind", "slot_minutes");

-- Новые блоки отчёта: топ товаров, сводка по кассирам, прибыль. По умолчанию для новых получателей добавлен топ товаров;
-- у существующих выбор не меняется.
ALTER TABLE "notification_recipients" DROP CONSTRAINT "notification_recipients_report_types_v";
ALTER TABLE "notification_recipients"
    ADD CONSTRAINT "notification_recipients_report_types_v"
        CHECK (cardinality("report_types") >= 1
               AND "report_types" <@ ARRAY['sales', 'payments', 'refunds', 'low_stock', 'top_products', 'cashiers', 'profit']);
ALTER TABLE "notification_recipients"
    ALTER COLUMN "report_types" SET DEFAULT ARRAY['sales', 'payments', 'refunds', 'low_stock', 'top_products'];

-- Страховка пропущенных отчётов «после закрытия смены» смотрит только отчёты этого вида.
CREATE OR REPLACE FUNCTION notify_unreported_shifts(p_limit integer)
RETURNS TABLE (tenant_id uuid, shift_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT DISTINCT ON (r.store_id, ((s.opened_at AT TIME ZONE 'Asia/Tashkent')::date)) s.tenant_id, s.id
    FROM shifts s
    JOIN registers r ON r.id = s.register_id AND r.tenant_id = s.tenant_id
    WHERE s.closed_at IS NOT NULL AND s.closed_at > now() - interval '2 days'
      AND NOT EXISTS (
          SELECT 1 FROM daily_reports d
          WHERE d.store_id = r.store_id AND d.kind = 'SHIFT_CLOSE'
            AND d.report_date = (s.opened_at AT TIME ZONE 'Asia/Tashkent')::date
      )
    ORDER BY r.store_id, ((s.opened_at AT TIME ZONE 'Asia/Tashkent')::date), s.closed_at
    LIMIT p_limit
$$;

-- Получатели отчётов по расписанию по всем магазинам: чат подключён, получатель включён, сотрудник активен, не кассир.
-- Решение «пора ли отправлять» принимает приложение (с подставляемым временем для тестов); здесь только выбор получателей.
CREATE FUNCTION notify_schedule_candidates()
RETURNS TABLE (
    out_tenant_id uuid,
    out_store_id uuid,
    out_store_name text,
    out_user_id uuid,
    out_role text,
    out_mode text,
    out_send_minutes integer,
    out_weekly_day integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT r.tenant_id, u.store_id, s.name, r.user_id, u.role::text, r.schedule_mode, r.send_minutes::integer, r.weekly_day::integer
    FROM notification_recipients r
    JOIN users u ON u.id = r.user_id AND u.tenant_id = r.tenant_id
    JOIN stores s ON s.id = u.store_id AND s.tenant_id = u.tenant_id
    WHERE r.chat_id IS NOT NULL AND r.enabled AND u.is_active AND u.role <> 'CASHIER'
      AND r.schedule_mode IN ('DAILY', 'WEEKLY')
    ORDER BY r.tenant_id, u.store_id, r.user_id
$$;

REVOKE ALL ON FUNCTION notify_schedule_candidates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_schedule_candidates() TO pos_app;
