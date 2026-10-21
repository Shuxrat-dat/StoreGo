import Link from "next/link";
import { redirect } from "next/navigation";
import { AddCategoryForm, AddUnitForm } from "@/components/catalog/catalog-forms";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getUnits } from "@/modules/catalog/service";

export default async function CatalogPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app");
  const { t, unit } = await getT();

  const [units, categories] = await Promise.all([getUnits(user), getCategories(user)]);
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-8 px-4 py-6">
      <h1 className="text-2xl font-semibold">{t("catalog.title")}</h1>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t("catalog.categories")}</h2>
        {categories.length === 0 ? (
          <p className="text-neutral-500">{t("catalog.empty")}</p>
        ) : (
          <ul className="list-disc pl-5">
            {categories.map((c) => (
              <li key={c.id}>{c.name}</li>
            ))}
          </ul>
        )}
        <AddCategoryForm categories={categories} />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">{t("catalog.units")}</h2>
        <ul className="list-disc pl-5">
          {units.map((u) => (
            <li key={u.id}>
              {unit(u.code)}
              {u.allowsFraction ? ` (${t("catalog.fraction")})` : ""}
            </li>
          ))}
        </ul>
        <AddUnitForm />
      </section>
      <Link href="/app" className="text-sm underline underline-offset-4">
        {t("nav.home")}
      </Link>
    </main>
  );
}
