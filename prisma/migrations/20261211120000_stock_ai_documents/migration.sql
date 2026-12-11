-- AI-приёмка (AI1): разобранные накладные и их строки. Остатки не затрагиваются.
CREATE TABLE "stock_ai_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "file_data" BYTEA NOT NULL,
    "content_hash" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'UPLOADED',
    "error" TEXT,
    "model" TEXT,
    "document_number" TEXT,
    "document_date" TEXT,
    "supplier_name" TEXT,
    "total_amount" DECIMAL(14,2),
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_ai_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_ai_document_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_number" INTEGER NOT NULL,
    "original_name" TEXT NOT NULL,
    "barcode" TEXT,
    "quantity" DECIMAL(14,3),
    "unit" TEXT,
    "unit_price" DECIMAL(14,2),
    "line_total" DECIMAL(14,2),
    "warnings" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "stock_ai_document_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_ai_documents_id_tenant_id_key" ON "stock_ai_documents"("id", "tenant_id");
CREATE UNIQUE INDEX "stock_ai_documents_tenant_id_content_hash_key" ON "stock_ai_documents"("tenant_id", "content_hash");
CREATE INDEX "stock_ai_documents_tenant_id_created_at_idx" ON "stock_ai_documents"("tenant_id", "created_at");
CREATE INDEX "stock_ai_document_items_document_id_idx" ON "stock_ai_document_items"("document_id");

ALTER TABLE "stock_ai_documents" ADD CONSTRAINT "stock_ai_documents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_ai_document_items" ADD CONSTRAINT "stock_ai_document_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_ai_document_items" ADD CONSTRAINT "stock_ai_document_items_document_id_tenant_id_fkey" FOREIGN KEY ("document_id", "tenant_id") REFERENCES "stock_ai_documents"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS (правило D25)
ALTER TABLE "stock_ai_documents" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_ai_documents" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
ALTER TABLE "stock_ai_document_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_ai_document_items" TO pos_app
    USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
