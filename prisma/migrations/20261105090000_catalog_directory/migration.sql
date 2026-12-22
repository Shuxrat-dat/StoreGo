-- Общий справочник товаров (B1, D72): штрихкод -> название, категория, единица, фото. Без цен. Одна запись на штрихкод для всех магазинов.
-- Исключение из правила tenant_id (как заявки и администраторы продукта): у pos_app нет прав на таблицу, всё идёт через функции SECURITY DEFINER.
-- Магазин может только искать одобренные записи (catalog_lookup, catalog_image); менять справочник может администратор продукта по сессии (admin_catalog_*).
CREATE TABLE "catalog_directory" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "barcode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT '',
    "unit_code" TEXT NOT NULL DEFAULT 'pcs',
    -- APPROVED — видна магазинам; PENDING и REJECTED — для предложений магазинов (B2), магазинам не отдаются.
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "source" TEXT NOT NULL DEFAULT 'ADMIN',
    "image" BYTEA,
    "image_content_type" TEXT,
    "image_width" INTEGER,
    "image_height" INTEGER,
    "image_sha256" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "catalog_directory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "catalog_directory_barcode_check" CHECK ("barcode" ~ '^[0-9A-Za-z-]{4,32}$'),
    CONSTRAINT "catalog_directory_name_check" CHECK (length(btrim("name")) BETWEEN 1 AND 200),
    CONSTRAINT "catalog_directory_category_check" CHECK (length("category") <= 100),
    CONSTRAINT "catalog_directory_unit_check" CHECK ("unit_code" ~ '^[a-z]{1,10}$'),
    CONSTRAINT "catalog_directory_status_check" CHECK ("status" IN ('APPROVED', 'PENDING', 'REJECTED')),
    CONSTRAINT "catalog_directory_source_check" CHECK ("source" IN ('ADMIN', 'IMPORT', 'STORE')),
    CONSTRAINT "catalog_directory_image_check" CHECK (
        ("image" IS NULL AND "image_content_type" IS NULL AND "image_sha256" IS NULL)
        OR ("image" IS NOT NULL AND "image_content_type" = 'image/webp' AND "image_sha256" IS NOT NULL AND octet_length("image") > 0)
    )
);
CREATE UNIQUE INDEX "catalog_directory_barcode_key" ON "catalog_directory"("barcode");
CREATE INDEX "catalog_directory_status_idx" ON "catalog_directory"("status");

ALTER TABLE "catalog_directory" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "catalog_directory" FROM pos_app;

-- ---------------------------------------------------------------------------
-- Для магазина: поиск одобренной записи по штрихкоду и её фото
-- ---------------------------------------------------------------------------

CREATE FUNCTION catalog_lookup(p_barcode text)
RETURNS TABLE (id uuid, barcode text, name text, category text, unit_code text, has_image boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT d.id, d.barcode, d.name, d.category, d.unit_code, (d.image IS NOT NULL)
    FROM catalog_directory d
    WHERE d.barcode = p_barcode AND d.status = 'APPROVED'
$$;

CREATE FUNCTION catalog_image(p_id uuid)
RETURNS TABLE (content_type text, data bytea, width integer, height integer, sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT d.image_content_type, d.image, d.image_width, d.image_height, d.image_sha256
    FROM catalog_directory d
    WHERE d.id = p_id AND d.status = 'APPROVED' AND d.image IS NOT NULL
$$;

-- ---------------------------------------------------------------------------
-- Для администратора продукта (сессия проверяется admin_require)
-- ---------------------------------------------------------------------------

CREATE FUNCTION admin_catalog_list(p_token_hash text, p_status text, p_pattern text, p_limit integer, p_offset integer)
RETURNS TABLE (
    id uuid, barcode text, name text, category text, unit_code text, status text, source text,
    has_image boolean, updated_at timestamptz, total bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY
    SELECT d.id, d.barcode, d.name, d.category, d.unit_code, d.status, d.source, (d.image IS NOT NULL), d.updated_at,
           count(*) OVER () AS total
    FROM catalog_directory d
    WHERE (p_status IS NULL OR d.status = p_status)
      AND (p_pattern IS NULL
           OR d.barcode ILIKE p_pattern ESCAPE '\'
           OR d.name ILIKE p_pattern ESCAPE '\'
           OR d.category ILIKE p_pattern ESCAPE '\')
    ORDER BY d.updated_at DESC, d.id
    LIMIT p_limit OFFSET p_offset;
END
$$;

CREATE FUNCTION admin_catalog_counts(p_token_hash text)
RETURNS TABLE (status text, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY SELECT d.status, count(*) FROM catalog_directory d GROUP BY d.status;
END
$$;

-- Создать (p_id пустой) или изменить запись. Штрихкод уникален во всём справочнике.
CREATE FUNCTION admin_catalog_save(
    p_token_hash text, p_id uuid, p_barcode text, p_name text, p_category text, p_unit_code text, p_status text
)
RETURNS TABLE (
    id uuid, barcode text, name text, category text, unit_code text, status text, source text,
    has_image boolean, updated_at timestamptz
)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_admin uuid;
    v_id uuid;
BEGIN
    v_admin := admin_require(p_token_hash);
    IF p_id IS NULL THEN
        INSERT INTO catalog_directory (barcode, name, category, unit_code, status, source, created_by, updated_at)
        VALUES (p_barcode, p_name, COALESCE(p_category, ''), COALESCE(p_unit_code, 'pcs'), COALESCE(p_status, 'APPROVED'), 'ADMIN', v_admin, now())
        RETURNING catalog_directory.id INTO v_id;
    ELSE
        UPDATE catalog_directory d SET
            barcode = COALESCE(p_barcode, d.barcode),
            name = COALESCE(p_name, d.name),
            category = COALESCE(p_category, d.category),
            unit_code = COALESCE(p_unit_code, d.unit_code),
            status = COALESCE(p_status, d.status),
            updated_at = now()
        WHERE d.id = p_id
        RETURNING d.id INTO v_id;
        IF v_id IS NULL THEN
            RAISE EXCEPTION 'CATALOG_NOT_FOUND';
        END IF;
    END IF;
    RETURN QUERY
    SELECT d.id, d.barcode, d.name, d.category, d.unit_code, d.status, d.source, (d.image IS NOT NULL), d.updated_at
    FROM catalog_directory d WHERE d.id = v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'CATALOG_BARCODE_TAKEN';
END
$$;

CREATE FUNCTION admin_catalog_delete(p_token_hash text, p_id uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_count integer;
BEGIN
    PERFORM admin_require(p_token_hash);
    DELETE FROM catalog_directory WHERE id = p_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
END
$$;

CREATE FUNCTION admin_catalog_set_image(
    p_token_hash text, p_id uuid, p_data bytea, p_width integer, p_height integer, p_sha256 text
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_count integer;
BEGIN
    PERFORM admin_require(p_token_hash);
    UPDATE catalog_directory SET image = p_data, image_content_type = 'image/webp', image_width = p_width, image_height = p_height,
        image_sha256 = p_sha256, updated_at = now()
    WHERE id = p_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
END
$$;

CREATE FUNCTION admin_catalog_clear_image(p_token_hash text, p_id uuid)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_count integer;
BEGIN
    PERFORM admin_require(p_token_hash);
    UPDATE catalog_directory SET image = NULL, image_content_type = NULL, image_width = NULL, image_height = NULL,
        image_sha256 = NULL, updated_at = now()
    WHERE id = p_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count > 0;
END
$$;

-- Фото записи для просмотра в админке (в том числе ещё не одобренной).
CREATE FUNCTION admin_catalog_image(p_token_hash text, p_id uuid)
RETURNS TABLE (content_type text, data bytea, sha256 text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM admin_require(p_token_hash);
    RETURN QUERY SELECT d.image_content_type, d.image, d.image_sha256 FROM catalog_directory d WHERE d.id = p_id AND d.image IS NOT NULL;
END
$$;

-- Массовая загрузка из файла: p_rows — массив объектов {barcode, name, category, unit}. Есть запись с таким штрихкодом — обновляется
-- (название, категория, единица; фото и статус сохраняются, одобренной становится только новая запись).
CREATE FUNCTION admin_catalog_import(p_token_hash text, p_rows jsonb)
RETURNS TABLE (created integer, updated integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_admin uuid;
    v_created integer := 0;
    v_updated integer := 0;
    v_row jsonb;
    v_inserted boolean;
BEGIN
    v_admin := admin_require(p_token_hash);
    FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
        INSERT INTO catalog_directory (barcode, name, category, unit_code, status, source, created_by, updated_at)
        VALUES (v_row->>'barcode', v_row->>'name', COALESCE(v_row->>'category', ''), COALESCE(v_row->>'unit', 'pcs'), 'APPROVED', 'IMPORT', v_admin, now())
        ON CONFLICT (barcode) DO UPDATE SET
            name = EXCLUDED.name, category = EXCLUDED.category, unit_code = EXCLUDED.unit_code, updated_at = now()
        RETURNING (xmax = 0) INTO v_inserted;
        IF v_inserted THEN v_created := v_created + 1; ELSE v_updated := v_updated + 1; END IF;
    END LOOP;
    RETURN QUERY SELECT v_created, v_updated;
END
$$;

-- Вызывать функции может только pos_app (приложение).
REVOKE ALL ON FUNCTION catalog_lookup(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION catalog_image(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_list(text, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_counts(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_save(text, uuid, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_delete(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_set_image(text, uuid, bytea, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_clear_image(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_image(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_catalog_import(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalog_lookup(text) TO pos_app;
GRANT EXECUTE ON FUNCTION catalog_image(uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_list(text, text, text, integer, integer) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_counts(text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_save(text, uuid, text, text, text, text, text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_delete(text, uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_set_image(text, uuid, bytea, integer, integer, text) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_clear_image(text, uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_image(text, uuid) TO pos_app;
GRANT EXECUTE ON FUNCTION admin_catalog_import(text, jsonb) TO pos_app;
