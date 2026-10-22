import { redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { Card, PageBody } from "@/components/ui/page";
import { getStockAlertT } from "@/lib/i18n/stockalert-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getUnits } from "@/modules/catalog/service";

export default async function NewProductPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app/products");

  const [units, categories] = await Promise.all([getUnits(user), getCategories(user)]);
  const { t: ta } = await getStockAlertT();
  return (
    <PageBody width="sm">
      <Card>
      <ProductForm
        units={units}
        categories={categories}
        minStockLabels={{ label: ta("minStock.label"), hint: ta("minStock.hint"), error: ta("minStock.error") }}
      />
      </Card>
    </PageBody>
  );
}
