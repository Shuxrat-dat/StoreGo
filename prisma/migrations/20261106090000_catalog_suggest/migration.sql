-- Предложения магазинов в общий справочник (B2, D73): запись со статусом PENDING и источником STORE; одобряет или отклоняет администратор продукта.
-- Какой магазин предложил, видит только администратор; магазинам эта колонка не отдаётся.
ALTER TABLE "catalog_directory" ADD COLUMN "suggested_by_tenant" UUID;
CREATE INDEX "catalog_directory_suggested_idx" ON "catalog_directory"("suggested_by_tenant") WHERE "status" = 'PENDING';

-- Предложить запись. CREATED — записано на проверку; EXISTS — такой штрихкод уже есть в справочнике в любом статусе
-- (отклонённую запись повторным предложением не вернуть); LIMIT — у магазина уже p_max_pending предложений на проверке.
CREATE FUNCTION catalog_suggest(
    p_tenant uuid, p_barcode text, p_name text, p_category text, p_unit_code text, p_max_pending integer
)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_pending integer;
BEGIN
    IF EXISTS (SELECT 1 FROM catalog_directory WHERE barcode = p_barcode) THEN
        RETURN 'EXISTS';
    END IF;
    SELECT count(*) INTO v_pending FROM catalog_directory WHERE suggested_by_tenant = p_tenant AND status = 'PENDING';
    IF v_pending >= p_max_pending THEN
        RETURN 'LIMIT';
    END IF;
    INSERT INTO catalog_directory (barcode, name, category, unit_code, status, source, suggested_by_tenant, updated_at)
    VALUES (p_barcode, p_name, COALESCE(p_category, ''), COALESCE(p_unit_code, 'pcs'), 'PENDING', 'STORE', p_tenant, now())
    ON CONFLICT (barcode) DO NOTHING;
    IF NOT FOUND THEN
        RETURN 'EXISTS';
    END IF;
    RETURN 'CREATED';
END
$$;

REVOKE ALL ON FUNCTION catalog_suggest(uuid, text, text, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog_suggest(uuid, text, text, text, text, integer) TO pos_app;
