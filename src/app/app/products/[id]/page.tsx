import { notFound, redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { ProductPackages } from "@/components/catalog/product-packages";
import { ProductPhoto } from "@/components/catalog/product-photo";
import { Card, PageBody } from "@/components/ui/page";
import { AppError } from "@/lib/errors";
import { getStockAlertT } from "@/lib/i18n/stockalert-server";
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
  const { t: ta } = await getStockAlertT();
  return (
    <PageBody width="sm">
      <Card>
      <ProductForm
        // Цена штуки могла пересчитаться от упаковки (F1): новая цена — новая форма с актуальным значением.
        key={`${product.salePrice}-${product.salePriceAuto}`}
        units={units}
        categories={categories}
        product={product}
        minStockLabels={{ label: ta("minStock.label"), hint: ta("minStock.hint"), error: ta("minStock.error") }}
      />
      </Card>
      <Card>
        <ProductPackages
          productId={product.id}
          unitCode={product.unitCode}
          allowsFraction={product.allowsFraction}
          isWeighed={product.isWeighed}
          salePrice={product.salePrice}
          salePriceAuto={product.salePriceAuto}
          packages={product.packages}
        />
      </Card>
      <Card>
        <ProductPhoto productId={product.id} name={product.name} imageUrl={product.imageUrl} />
      </Card>
    </PageBody>
  );
}
