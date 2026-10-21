import { notFound, redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { AppError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getProduct, getUnits } from "@/modules/catalog/service";

export default async function EditProductPage({ params }: PageProps<"/app/products/[id]">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "catalog.edit")) redirect("/app/products");

  const { id } = await params;
  const product = await getProduct(user, id).catch((e) => {
    // Неверный или чужой id -> 404; остальные ошибки пробрасываем.
    if (e instanceof AppError || e?.name === "ZodError") return null;
    throw e;
  });
  if (!product) notFound();

  const [units, categories] = await Promise.all([getUnits(user), getCategories(user)]);
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-6">
      <ProductForm units={units} categories={categories} product={product} />
    </main>
  );
}
