-- Заявки с публичного лендинга (этап 2). Принадлежат продукту, поэтому БЕЗ tenant_id.
-- Роль приложения pos_app не имеет прав на таблицу: писать можно только через lead_create(),
-- читать — позже через отдельные функции админки продукта.

CREATE TABLE "leads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "store_name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "products_range" TEXT NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "intent" TEXT NOT NULL,
    "plan" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "source" TEXT NOT NULL DEFAULT 'landing',
    "ip_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leads_name_len" CHECK (char_length("name") BETWEEN 2 AND 100),
    CONSTRAINT "leads_phone_fmt" CHECK ("phone" ~ '^\+998[0-9]{9}$'),
    CONSTRAINT "leads_store_name_len" CHECK (char_length("store_name") BETWEEN 2 AND 150),
    CONSTRAINT "leads_city_len" CHECK (char_length("city") BETWEEN 2 AND 100),
    CONSTRAINT "leads_products_range_v" CHECK ("products_range" IN ('small', 'medium', 'large', 'opening')),
    CONSTRAINT "leads_comment_len" CHECK (char_length("comment") <= 1000),
    CONSTRAINT "leads_intent_v" CHECK ("intent" IN ('demo', 'callback')),
    CONSTRAINT "leads_plan_v" CHECK ("plan" IS NULL OR "plan" IN ('start', 'business', 'pro')),
    CONSTRAINT "leads_status_v" CHECK ("status" IN ('NEW', 'IN_PROGRESS', 'CONNECTED', 'REJECTED')),
    CONSTRAINT "leads_ip_hash_fmt" CHECK ("ip_hash" ~ '^[0-9a-f]{64}$')
);

CREATE INDEX "leads_ip_hash_created_at_idx" ON "leads"("ip_hash", "created_at");
CREATE INDEX "leads_status_created_at_idx" ON "leads"("status", "created_at");

-- Одна открытая заявка на телефон; после CONNECTED или REJECTED тот же телефон может подать новую.
CREATE UNIQUE INDEX "leads_open_phone_key" ON "leads"("phone") WHERE "status" IN ('NEW', 'IN_PROGRESS');

-- RLS включена без политик: роль pos_app не видит строки, даже если права когда-то выдадут по ошибке.
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "leads" FROM pos_app;

-- Приём заявки: лимит новых заявок с одного IP (хэш) и дедупликация открытых заявок по телефону.
-- Возвращает true, если создана новая заявка; false, если открытая заявка с этим телефоном уже есть.
CREATE FUNCTION lead_create(
    p_name text, p_phone text, p_store_name text, p_city text,
    p_products_range text, p_comment text, p_intent text, p_plan text, p_ip_hash text
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_recent integer;
    v_created integer;
BEGIN
    -- Последовательные проверки лимита для одного IP (иначе параллельные запросы проскочат).
    PERFORM pg_advisory_xact_lock(hashtext('lead_ip:' || p_ip_hash));
    SELECT count(*) INTO v_recent FROM leads
    WHERE ip_hash = p_ip_hash AND created_at > now() - interval '1 hour';
    IF v_recent >= 5 THEN
        RAISE EXCEPTION 'LEAD_RATE_LIMITED';
    END IF;

    INSERT INTO leads (name, phone, store_name, city, products_range, comment, intent, plan, ip_hash, updated_at)
    VALUES (p_name, p_phone, p_store_name, p_city, p_products_range, p_comment, p_intent, p_plan, p_ip_hash, now())
    ON CONFLICT (phone) WHERE status IN ('NEW', 'IN_PROGRESS') DO NOTHING;
    GET DIAGNOSTICS v_created = ROW_COUNT;
    RETURN v_created > 0;
END
$$;

REVOKE ALL ON FUNCTION lead_create(text, text, text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION lead_create(text, text, text, text, text, text, text, text, text) TO pos_app;
