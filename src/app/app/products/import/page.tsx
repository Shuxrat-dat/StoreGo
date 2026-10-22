import Link from "next/link";
import { redirect } from "next/navigation";
import { ImportForm } from "@/components/catalog/import-form";
import { buttonVariants } from "@/components/ui/button";
import { Card, PageBody, PageHeader } from "@/components/ui/page";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";

export default async function ImportPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app/products");
  const { t } = await getT();

  return (
    <PageBody width="sm">
      <PageHeader
        title={t("import.title")}
        description={t("import.hint")}
        actions={
          <Link href="/app/products" className={buttonVariants({ size: "lg", variant: "outline", className: "h-11" })}>
            {t("nav.back")}
          </Link>
        }
      />
      <Card>
        {/* Скачивание файла, не навигация между страницами. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/api/v1/products/import/template" className="mb-4 inline-block text-base font-medium text-pos-primary underline underline-offset-4">
          {t("import.template")}
        </a>
        <ImportForm />
      </Card>
    </PageBody>
  );
}
