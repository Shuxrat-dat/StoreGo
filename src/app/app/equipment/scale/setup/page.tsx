import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { WeighedSetup } from "@/components/scale/weighed-setup";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getLocale } from "@/lib/i18n/server";
import { weighedSetupTranslate } from "@/lib/i18n/weighed-setup-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getWeighedSetup } from "@/modules/catalog/weighed-setup";

// Подготовка весовых товаров: категории и номера PLU пачкой с предпросмотром. Владелец и администратор.
export default async function WeighedSetupPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage") || !can(user, "catalog.edit")) redirect("/app");
  const locale = await getLocale();
  const data = await getWeighedSetup(user);

  return (
    <PageBody width="md">
      <Link href="/app/equipment/scale" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {weighedSetupTranslate(locale, "back")}
      </Link>
      <PageHeader title={weighedSetupTranslate(locale, "title")} />
      <WeighedSetup locale={locale} data={data} />
    </PageBody>
  );
}
