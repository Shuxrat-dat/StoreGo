-- Быстрый ввод в справочник (B1c): список уже существующих категорий для подсказок, чтобы не плодить «Вода», «вода», «Воды».
-- Как и остальные функции админки справочника, проверяет сессию администратора (admin_require).
CREATE FUNCTION admin_catalog_categories(p_token_hash text)
RETURNS TABLE (category text, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY
    SELECT d.category, count(*)
    FROM catalog_directory d
    WHERE d.category <> ''
    GROUP BY d.category
    ORDER BY count(*) DESC, d.category
    LIMIT 500;
END
$$;

REVOKE ALL ON FUNCTION admin_catalog_categories(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_catalog_categories(text) TO pos_app;
