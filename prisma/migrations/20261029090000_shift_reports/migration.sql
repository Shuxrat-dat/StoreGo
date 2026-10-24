-- Отчёт «после закрытия смены» теперь по каждой смене и по её цифрам, а не один на магазин и дату (D50).
-- Уникальность «магазин + дата + вид + время» остаётся только для отчётов по расписанию (DAILY, WEEKLY);
-- отчёт смены уникален по shift_id. Частичный индекс в schema.prisma не описывается (как shifts_one_open_per_*).

DROP INDEX "daily_reports_store_id_report_date_kind_slot_minutes_key";
CREATE UNIQUE INDEX "daily_reports_store_id_report_date_kind_slot_minutes_key"
    ON "daily_reports"("store_id", "report_date", "kind", "slot_minutes")
    WHERE "kind" <> 'SHIFT_CLOSE';
CREATE UNIQUE INDEX "daily_reports_shift_id_key" ON "daily_reports"("shift_id");

-- NOT VALID: старые строки не перепроверяются (все они создавались со сменой), новые проверяются.
ALTER TABLE "daily_reports"
    ADD CONSTRAINT "daily_reports_shift_close_has_shift_v" CHECK ("kind" <> 'SHIFT_CLOSE' OR "shift_id" IS NOT NULL) NOT VALID;

-- Страховка пропущенных отчётов: каждая закрытая смена без своего отчёта (раньше — одна смена на магазин и дату).
CREATE OR REPLACE FUNCTION notify_unreported_shifts(p_limit integer)
RETURNS TABLE (tenant_id uuid, shift_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT s.tenant_id, s.id
    FROM shifts s
    WHERE s.closed_at IS NOT NULL AND s.closed_at > now() - interval '2 days'
      AND NOT EXISTS (SELECT 1 FROM daily_reports d WHERE d.shift_id = s.id)
    ORDER BY s.closed_at
    LIMIT p_limit
$$;
