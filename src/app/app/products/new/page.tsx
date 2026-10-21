import { redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getUnits } from "@/modules/catalog/service";

export default async function NewProductPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app/products");

  const [units, categories] = await Promise.all([getUnits(user), getCategories(user)]);
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-6">
      <ProductForm units={units} categories={categories} />
    </main>
  );
}
