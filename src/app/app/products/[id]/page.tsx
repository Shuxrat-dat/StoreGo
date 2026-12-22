import { notFound, redirect } from "next/navigation";
import { ProductForm } from "@/components/catalog/product-form";
import { ProductPackages } from "@/components/catalog/product-packages";
import { ProductPhoto } from "@/components/catalog/product-photo";
import { ProductRemove } from "@/components/catalog/product-remove";
import { ProductLabels } from "@/components/labels/product-labels";
import { Card, PageBody } from "@/components/ui/page";
import { AppError } from "@/lib/errors";
import { getT } from "@/lib/i18n/server";
import { getStockAlertT } from "@/lib/i18n/stockalert-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getCategories, getProduct, getUnits } from "@/modules/catalog/service";
import { getProductLabel } from "@/modules/labels/service";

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

  const { t } = await getT();
  // Архивный товар (G2) не правится: только пояснение и возврат из архива.
  if (product.archivedAt) {
    return (
      <PageBody width="sm">
        <Card>
          <h1 className="mb-2 text-2xl font-semibold">{product.name}</h1>
          <p className="mb-4 text-base text-pos-muted">{t("products.archivedNote")}</p>
          <ProductRemove productId={product.id} name={product.name} archived />
        </Card>
      </PageBody>
    );
  }

  const [units, categories, label] = await Promise.all([getUnits(user), getCategories(user), getProductLabel(user, product.id)]);
  const { t: ta } = await getStockAlertT();
  return (
    <PageBody width="sm">
      <Card>
      <ProductForm
        // Цена штуки могла пересчитаться от упаковки (F1), штрихкод — создаться для этикетки (E4): новая форма с актуальными значениями.
        key={`${product.salePrice}-${product.salePriceAuto}-${product.barcodes.join(",")}`}
        units={units}
        categories={categories}
        product={product}
        minStockLabels={{ label: ta("minStock.label"), hint: ta("minStock.hint"), error: ta("minStock.error") }}
      />
      </Card>
      <Card>
        <ProductLabels label={label} />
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
      <Card>
        <ProductRemove productId={product.id} name={product.name} archived={false} afterDelete="/app/products" />
      </Card>
    </PageBody>
  );
}
