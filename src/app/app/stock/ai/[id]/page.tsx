import { AlertTriangle, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AiRetryButton } from "@/components/stock/ai-upload-form";
import { Badge, Card, PageBody, PageHeader } from "@/components/ui/page";
import { AppError } from "@/lib/errors";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { stockAiMessages, stockAiTranslate, type StockAiKey } from "@/lib/i18n/stock-ai-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getDocument } from "@/modules/stock-ai/service";

const qtyText = (q: string | null) => (q === null ? null : q.replace(/\.?0+$/, "").replace(".", ","));

// Результат разбора накладной (AI1): шапка, строки и предупреждения. Только просмотр.
export default async function StockAiDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "stock.manage")) redirect("/app");
  const { t: tm, locale } = await getT();
  const t = (key: StockAiKey, vars?: Record<string, string | number>) => stockAiTranslate(locale, key, vars);
  const warn = (code: string) => (`warn.${code}` in stockAiMessages[locale] ? t(`warn.${code}` as StockAiKey) : code);
  const { id } = await params;
  // Не UUID или чужой документ (RLS) — одинаково «не найдено».
  const doc = await getDocument(user, id).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") return null;
    throw e;
  });
  if (!doc) notFound();
  const dash = t("noValue");
  const money = (v: string | null) => (v === null ? dash : formatMoney(v, tm("money.suffix")));
  const errText = doc.error ? (`err.${doc.error}` in stockAiMessages[locale] ? t(`err.${doc.error}` as StockAiKey) : t("err.READ_FAILED")) : null;

  return (
    <PageBody width="lg">
      <Link href="/app/stock/ai" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {t("title")}
      </Link>
      <PageHeader title={doc.fileName} description={`${t(`source.${doc.source as "TABLE"}`)} · ${t(`status.${doc.status as "UPLOADED"}`)}`} />

      {errText && (
        <Card>
          <p role="alert" className="mb-3 font-medium text-pos-danger">
            {errText}
          </p>
          {doc.status === "FAILED" && <AiRetryButton id={doc.id} />}
        </Card>
      )}

      {doc.status === "EXTRACTED" && (
        <>
          <Card>
            <dl className="grid gap-3 sm:grid-cols-4">
              <div><dt className="text-sm text-pos-muted">{t("supplier")}</dt><dd className="font-semibold">{doc.supplierName ?? dash}</dd></div>
              <div><dt className="text-sm text-pos-muted">{t("number")}</dt><dd className="font-semibold">{doc.documentNumber ?? dash}</dd></div>
              <div><dt className="text-sm text-pos-muted">{t("date")}</dt><dd className="font-semibold">{doc.documentDate ?? dash}</dd></div>
              <div><dt className="text-sm text-pos-muted">{t("total")}</dt><dd className="font-semibold tabular-nums">{money(doc.totalAmount)}</dd></div>
            </dl>
            {doc.warnings.map((w) => (
              <p key={w} className="mt-3 flex items-center gap-2 text-sm font-medium text-pos-warning">
                <AlertTriangle className="size-4" aria-hidden />
                {warn(w)}
              </p>
            ))}
          </Card>

          <Card>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-pos-muted">
                  <tr>
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">{t("col.name")}</th>
                    <th className="py-2 pr-3">{t("col.barcode")}</th>
                    <th className="py-2 pr-3 text-right">{t("col.qty")}</th>
                    <th className="py-2 pr-3">{t("col.unit")}</th>
                    <th className="py-2 pr-3 text-right">{t("col.price")}</th>
                    <th className="py-2 text-right">{t("col.total")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pos-line">
                  {doc.items.map((i) => (
                    <tr key={i.lineNumber} className="align-top">
                      <td className="py-2 pr-3 text-pos-muted">{i.lineNumber}</td>
                      <td className="py-2 pr-3 font-medium">
                        {i.originalName}
                        {i.warnings.map((w) => (
                          <Badge key={w} tone="warning">{warn(w)}</Badge>
                        ))}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{i.barcode ?? dash}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{qtyText(i.quantity) ?? dash}</td>
                      <td className="py-2 pr-3">{i.unit ?? dash}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{money(i.unitPrice)}</td>
                      <td className="py-2 text-right tabular-nums">{money(i.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-sm text-pos-muted">{t("readOnly")}</p>
          </Card>
        </>
      )}
    </PageBody>
  );
}
