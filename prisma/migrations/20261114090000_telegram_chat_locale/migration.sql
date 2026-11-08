-- Язык сообщений бота (команда /til): меняет язык всем привязкам этого чата.
-- Как и остальные функции бота (20261026090000_telegram_bot_commands): SECURITY DEFINER, принимает chat_id чата,
-- из которого пришло сообщение, и никогда не принимает магазин или сотрудника из текста пользователя. Новых таблиц нет.
-- Допустимые значения языка ограничивает CHECK notification_recipients_locale_v.
CREATE FUNCTION telegram_chat_locale_save(p_chat_id bigint, p_locale text)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
    WITH changed AS (
        UPDATE notification_recipients
        SET locale = p_locale, updated_at = now()
        WHERE chat_id = p_chat_id AND p_locale IN ('ru', 'uz-Latn')
        RETURNING 1
    )
    SELECT count(*)::int FROM changed
$$;

REVOKE ALL ON FUNCTION telegram_chat_locale_save(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION telegram_chat_locale_save(bigint, text) TO pos_app;
