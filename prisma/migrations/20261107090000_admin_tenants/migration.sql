-- Магазины в админке продукта (T7c, D74): список организаций с тарифом и смена тарифа администратором. Функции проверяют сессию
-- администратора (admin_require); у pos_app по-прежнему нет прав на чужие данные, кроме как через эти функции.

-- Список организаций: название, магазин, владелец, тариф, сколько активных сотрудников (с владельцем) и касс.
-- p_pattern — подстрока для ILIKE (экранирована вызывающим) по названию организации, магазина и логину владельца.
CREATE FUNCTION admin_tenants_list(p_token_hash text, p_pattern text, p_limit integer, p_offset integer)
RETURNS TABLE (
    id uuid, name text, plan text, status text, store_name text, owner_login text, owner_name text,
    staff_count integer, register_count integer, created_at timestamptz, total bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY
    SELECT t.id, t.name, t.plan, t.status,
           (SELECT s.name FROM stores s WHERE s.tenant_id = t.id ORDER BY s.created_at LIMIT 1),
           (SELECT u.login FROM users u WHERE u.tenant_id = t.id AND u.role = 'OWNER' ORDER BY u.created_at LIMIT 1),
           (SELECT u.full_name FROM users u WHERE u.tenant_id = t.id AND u.role = 'OWNER' ORDER BY u.created_at LIMIT 1),
           (SELECT count(*)::integer FROM users u WHERE u.tenant_id = t.id AND u.is_active),
           (SELECT count(*)::integer FROM registers r WHERE r.tenant_id = t.id),
           t.created_at,
           count(*) OVER () AS total
    FROM tenants t
    WHERE p_pattern IS NULL
       OR t.name ILIKE p_pattern ESCAPE '\'
       OR EXISTS (SELECT 1 FROM stores s WHERE s.tenant_id = t.id AND s.name ILIKE p_pattern ESCAPE '\')
       OR EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = t.id AND u.role = 'OWNER' AND u.login ILIKE p_pattern ESCAPE '\')
    ORDER BY t.created_at DESC, t.id
    LIMIT p_limit OFFSET p_offset;
END
$$;

-- Сменить тариф организации. Любой переход между START, BUSINESS и PRO разрешён; уже созданные сотрудники и кассы при понижении
-- остаются (лимит мешает только создавать новых). Смена пишется в журнал администратора.
CREATE FUNCTION admin_tenant_set_plan(p_token_hash text, p_tenant_id uuid, p_plan text)
RETURNS TABLE (id uuid, name text, plan text, previous_plan text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_admin uuid;
    v_old text;
BEGIN
    v_admin := admin_require(p_token_hash);
    IF p_plan IS NULL OR p_plan NOT IN ('START', 'BUSINESS', 'PRO') THEN
        RAISE EXCEPTION 'TENANT_PLAN_INVALID';
    END IF;
    SELECT t.plan INTO v_old FROM tenants t WHERE t.id = p_tenant_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'TENANT_NOT_FOUND';
    END IF;
    IF v_old <> p_plan THEN
        UPDATE tenants t SET plan = p_plan, updated_at = now() WHERE t.id = p_tenant_id;
        INSERT INTO platform_audit (admin_id, action, detail)
        VALUES (v_admin, 'tenant_plan', jsonb_build_object('tenantId', p_tenant_id, 'from', v_old, 'to', p_plan));
    END IF;
    RETURN QUERY SELECT t.id, t.name, t.plan, v_old FROM tenants t WHERE t.id = p_tenant_id;
END
$$;

REVOKE ALL ON FUNCTION admin_tenants_list(text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_tenant_set_plan(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_tenants_list(text, text, integer, integer) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_tenant_set_plan(text, uuid, text) TO pos_app;
