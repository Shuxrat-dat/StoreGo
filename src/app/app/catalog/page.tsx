import { redirect } from "next/navigation";
import { AddCategoryForm, AddUnitForm } from "@/components/catalog/catalog-forms";
import { Badge, Card, PageBody, PageHeader } from "@/components/ui/page";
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
    <PageBody>
      <PageHeader title={t("catalog.title")} />
      <div className="grid items-start gap-6 md:grid-cols-2">
        <Card title={t("catalog.categories")}>
          {categories.length === 0 ? (
            <p className="mb-4 text-pos-muted">{t("catalog.empty")}</p>
          ) : (
            <ul className="mb-4 flex flex-wrap gap-2">
              {categories.map((c) => (
                <li key={c.id}>
                  <Badge tone="info">{c.name}</Badge>
                </li>
              ))}
            </ul>
          )}
          <AddCategoryForm categories={categories} />
        </Card>
        <Card title={t("catalog.units")}>
          <ul className="mb-4 flex flex-wrap gap-2">
            {units.map((u) => (
              <li key={u.id}>
                <Badge>
                  {unit(u.code)}
                  {u.allowsFraction ? ` (${t("catalog.fraction")})` : ""}
                </Badge>
              </li>
            ))}
          </ul>
          <AddUnitForm />
        </Card>
      </div>
    </PageBody>
  );
}
