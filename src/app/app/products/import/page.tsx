import Link from "next/link";
import { redirect } from "next/navigation";
import { ImportForm } from "@/components/catalog/import-form";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";

export default async function ImportPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app/products");
  const { t } = await getT();

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 py-6">
      <h1 className="text-2xl font-semibold">{t("import.title")}</h1>
      <p className="text-sm text-neutral-600">{t("import.hint")}</p>
      {/* Скачивание файла, не навигация между страницами. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/api/v1/products/import/template" className="text-base underline underline-offset-4">
        {t("import.template")}
      </a>
      <ImportForm />
      <Link href="/app/products" className="text-sm underline underline-offset-4">
        {t("nav.back")}
      </Link>
    </main>
  );
}
