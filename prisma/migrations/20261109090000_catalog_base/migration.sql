-- Готовая база товаров для магазина (B4, D75): магазин может загрузить в свой каталог одобренные записи общего справочника
-- (штрихкод, название, категория, единица; без цен и фото). Как и catalog_lookup, это единственный путь магазина к таблице справочника.
CREATE FUNCTION catalog_base_count()
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT count(*) FROM catalog_directory WHERE status = 'APPROVED'
$$;

-- Порция одобренных записей после штрихкода p_after (NULL — с начала), по возрастанию штрихкода; не больше 1000 за раз.
CREATE FUNCTION catalog_base_page(p_after text, p_limit integer)
RETURNS TABLE (barcode text, name text, category text, unit_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT d.barcode, d.name, d.category, d.unit_code
    FROM catalog_directory d
    WHERE d.status = 'APPROVED' AND (p_after IS NULL OR d.barcode > p_after)
    ORDER BY d.barcode
    LIMIT LEAST(GREATEST(p_limit, 1), 1000)
$$;

REVOKE ALL ON FUNCTION catalog_base_count() FROM PUBLIC;
REVOKE ALL ON FUNCTION catalog_base_page(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog_base_count() TO pos_app;
GRANT EXECUTE ON FUNCTION catalog_base_page(text, integer) TO pos_app;
