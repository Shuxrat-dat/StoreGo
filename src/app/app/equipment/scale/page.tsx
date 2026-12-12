import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ScaleSetup } from "@/components/scale/scale-setup";
import { buttonVariants } from "@/components/ui/button";
import { Card, PageBody, PageHeader } from "@/components/ui/page";
import { getLocale } from "@/lib/i18n/server";
import { scaleTranslate } from "@/lib/i18n/scale-messages";
import { weighedSetupTranslate } from "@/lib/i18n/weighed-setup-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getScaleProfile } from "@/modules/equipment/scale";
import { getScaleExport } from "@/modules/equipment/scale-export";

// Формат весовой этикетки (T23, E3): настройка по образцам; файл весовых товаров для весов (E5a). Владелец и администратор (как весь раздел «Оборудование»).
export default async function ScalePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();
  const [{ profile }, scaleExport] = await Promise.all([getScaleProfile(user), getScaleExport(user)]);
  const t = (key: Parameters<typeof scaleTranslate>[1], vars?: Record<string, string | number>) => scaleTranslate(locale, key, vars);

  return (
    <PageBody width="md">
      <Link href="/app/equipment" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {scaleTranslate(locale, "back")}
      </Link>
      <PageHeader title={scaleTranslate(locale, "title")} />
      <ScaleSetup locale={locale} initial={profile} />
      <Link href="/app/equipment/scale/plu" className={buttonVariants({ size: "lg", variant: "outline" }) + " h-11 self-start"}>
        {weighedSetupTranslate(locale, "list.title")}
      </Link>
      {can(user, "catalog.edit") && (
        <Link href="/app/equipment/scale/setup" className={buttonVariants({ size: "lg", variant: "outline" }) + " h-11 self-start"}>
          {weighedSetupTranslate(locale, "title")}
        </Link>
      )}
      {/* Выгрузка весовых товаров в весы (E5a): файл для программы производителя весов. */}
      <Card title={t("export.title")}>
        <div className="flex flex-col gap-3 text-base">
          <p className="text-pos-muted">{t("export.intro")}</p>
          <p className="font-medium">{scaleExport.items.length > 0 ? t("export.count", { n: scaleExport.items.length }) : t("export.empty")}</p>
          {scaleExport.withoutPlu.length > 0 && (
            <p className="text-amber-800">{t("export.withoutPlu", { names: scaleExport.withoutPlu.join(", ") })}</p>
          )}
          <a href="/api/v1/equipment/scale/products" download className={buttonVariants({ size: "lg", variant: "default" }) + " h-11 self-start"}>
            {t("export.download")}
          </a>
          <p className="text-sm text-pos-muted">{t("export.yespos.hint")}</p>
          <a href="/api/v1/equipment/scale/products?format=yespos" download className={buttonVariants({ size: "lg", variant: "outline" }) + " h-11 self-start"}>
            {t("export.yespos")}
          </a>
          <p className="text-sm text-amber-800">{t("export.notVerified")}</p>
        </div>
      </Card>
    </PageBody>
  );
}
