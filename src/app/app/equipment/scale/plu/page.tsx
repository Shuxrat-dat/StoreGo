import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PluLabels } from "@/components/scale/plu-labels";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getLocale } from "@/lib/i18n/server";
import { weighedSetupTranslate } from "@/lib/i18n/weighed-setup-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getWeighedPluList } from "@/modules/catalog/weighed-setup";

// Шпаргалка «Весовые товары: PLU»: поиск, фильтр, печать на принтер этикеток. Владелец и администратор (printer.manage).
export default async function PluListPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "printer.manage")) redirect("/app");
  const locale = await getLocale();
  const items = await getWeighedPluList(user);

  return (
    <PageBody width="md">
      <Link href="/app/equipment/scale" className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-pos-primary">
        <ArrowLeft className="size-4" aria-hidden />
        {weighedSetupTranslate(locale, "back")}
      </Link>
      <PageHeader title={weighedSetupTranslate(locale, "list.title")} />
      <PluLabels locale={locale} items={items} />
    </PageBody>
  );
}
