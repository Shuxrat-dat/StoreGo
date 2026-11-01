import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ScaleSetup } from "@/components/scale/scale-setup";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getLocale } from "@/lib/i18n/server";
import { scaleTranslate } from "@/lib/i18n/scale-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getScaleProfile } from "@/modules/equipment/scale";

// Формат весовой этикетки (T23, E3): настройка по образцам. Владелец и администратор (как весь раздел «Оборудование»).
export default async function ScalePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();
  const { profile } = await getScaleProfile(user);

  return (
    <PageBody width="md">
      <Link href="/app/equipment" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {scaleTranslate(locale, "back")}
      </Link>
      <PageHeader title={scaleTranslate(locale, "title")} />
      <ScaleSetup locale={locale} initial={profile} />
    </PageBody>
  );
}
