import { ArrowLeft, FileText } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AiUploadForm } from "@/components/stock/ai-upload-form";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { getT } from "@/lib/i18n/server";
import { stockAiTranslate, type StockAiKey } from "@/lib/i18n/stock-ai-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listDocuments } from "@/modules/stock-ai/service";

// AI-приёмка (AI1): загрузка накладной и список загруженных. Остатки не меняются.
export default async function StockAiPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "stock.manage")) redirect("/app");
  const { locale } = await getT();
  const t = (key: StockAiKey, vars?: Record<string, string | number>) => stockAiTranslate(locale, key, vars);
  const list = await listDocuments(user);

  return (
    <PageBody width="md">
      <Link href="/app/stock" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("back")}
      </Link>
      <PageHeader title={t("title")} description={t("intro")} />
      <Card title={t("upload")}>
        <AiUploadForm />
      </Card>
      <Card title={t("recent")}>
        {list.items.length === 0 ? (
          <EmptyState icon={FileText} title={t("empty")} />
        ) : (
          <ul className="flex flex-col divide-y divide-pos-line">
            {list.items.map((d) => (
              <li key={d.id}>
                <Link href={`/app/stock/ai/${d.id}`} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{d.supplierName ?? d.fileName}</span>
                    <span className="block text-sm text-pos-muted">
                      {d.fileName} · {t(`source.${d.source as "TABLE" | "GEMINI"}`)} · {t("items", { count: d.itemsCount })}
                    </span>
                  </span>
                  <Badge tone={d.status === "FAILED" ? "danger" : d.status === "EXTRACTED" ? "success" : "warning"}>{t(`status.${d.status as "UPLOADED"}`)}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageBody>
  );
}
