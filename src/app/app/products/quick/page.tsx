import Link from "next/link";
import { redirect } from "next/navigation";
import { QuickAddPanel } from "@/components/catalog/quick-add-panel";
import { buttonVariants } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/ui/page";
import { getT } from "@/lib/i18n/server";
import { quickaddTranslate, type QuickAddKey } from "@/lib/i18n/quickadd-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getUnits } from "@/modules/catalog/service";

// Быстрое добавление товаров со сканера. Создавать товары могут владелец и администратор (catalog.edit).
export default async function QuickAddPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app/products");
  const { locale } = await getT();
  const tq = (key: QuickAddKey) => quickaddTranslate(locale, key);
  const [units, categories] = await Promise.all([getUnits(user), getCategories(user)]);

  return (
    <PageBody>
      <PageHeader
        title={tq("panel.title")}
        description={tq("panel.intro")}
        actions={
          <>
            <Link href="/app/products" className={buttonVariants({ size: "lg", variant: "outline", className: "h-11" })}>
              {tq("panel.list")}
            </Link>
            <Link href="/app/products/new" className={buttonVariants({ size: "lg", variant: "outline", className: "h-11" })}>
              {tq("panel.advanced")}
            </Link>
          </>
        }
      />
      <QuickAddPanel units={units} categories={categories} />
    </PageBody>
  );
}
