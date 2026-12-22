-- Команды Telegram-бота (этап 1): список магазинов, привязанных к чату, и отвязка чата.
-- Бот работает по всем магазинам, поэтому доступ — только функциями SECURITY DEFINER (как в 20261024090000_notifications).
-- Обе функции принимают chat_id чата, из которого пришло сообщение, и никогда не принимают магазин из текста пользователя.
-- Новых таблиц нет.

-- Привязки этого чата: сотрудник, магазин, роль, язык и признак «получает отчёты».
-- eligible = сотрудник активен, не кассир и получатель включён (кладовщику включает владелец).
CREATE FUNCTION telegram_chat_links(p_chat_id bigint)
RETURNS TABLE (
    out_user_id uuid,
    out_tenant_id uuid,
    out_store_id uuid,
    out_store_name text,
    out_full_name text,
    out_role text,
    out_locale text,
    out_eligible boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT r.user_id, r.tenant_id, u.store_id, s.name, u.full_name, u.role::text, r.locale,
           (u.is_active AND u.role <> 'CASHIER' AND r.enabled)
    FROM notification_recipients r
    JOIN users u ON u.id = r.user_id AND u.tenant_id = r.tenant_id
    LEFT JOIN stores s ON s.id = u.store_id AND s.tenant_id = u.tenant_id
    WHERE r.chat_id = p_chat_id
    ORDER BY s.name, u.full_name
$$;

-- Отвязка в этом чате: одного сотрудника (p_user_id) или всех привязок чата (NULL). Чужие чаты затронуть нельзя.
CREATE FUNCTION telegram_chat_unlink(p_chat_id bigint, p_user_id uuid)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH changed AS (
        UPDATE notification_recipients
        SET chat_id = NULL, linked_at = NULL, updated_at = now()
        WHERE chat_id = p_chat_id AND (p_user_id IS NULL OR user_id = p_user_id)
        RETURNING 1
    )
    SELECT count(*)::int FROM changed
$$;

REVOKE ALL ON FUNCTION telegram_chat_links(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION telegram_chat_unlink(bigint, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION telegram_chat_links(bigint) TO pos_app;
GRANT EXECUTE ON FUNCTION telegram_chat_unlink(bigint, uuid) TO pos_app;
