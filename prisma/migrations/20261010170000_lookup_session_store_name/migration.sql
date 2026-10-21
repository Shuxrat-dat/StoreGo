-- Добавляем store_name в auth_lookup_session (для страницы /app).
-- Меняется набор возвращаемых колонок, поэтому функция пересоздаётся.
DROP FUNCTION auth_lookup_session(text);

CREATE FUNCTION auth_lookup_session(p_token_hash text)
RETURNS TABLE (
    session_id uuid, user_id uuid, tenant_id uuid, store_id uuid, store_name text,
    login text, full_name text, role "role", expires_at timestamptz
)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH s AS (
        UPDATE sessions SET last_seen_at = now()
        WHERE token_hash = p_token_hash AND expires_at > now()
        AND EXISTS (SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.is_active)
        RETURNING id, user_id, tenant_id, expires_at
    )
    SELECT s.id, s.user_id, s.tenant_id, u.store_id, st.name, u.login, u.full_name, u.role, s.expires_at
    FROM s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN stores st ON st.id = u.store_id AND st.tenant_id = s.tenant_id
$$;

REVOKE ALL ON FUNCTION auth_lookup_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_lookup_session(text) TO pos_app;
