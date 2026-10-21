import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { listProducts } from "@/modules/catalog/service";

export default async function ProductsPage({ searchParams }: PageProps<"/app/products">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { t, unit } = await getT();

  const sp = await searchParams;
  const search = typeof sp.search === "string" ? sp.search : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : "1") || 1);
  const result = await listProducts(user, { search: search || undefined, page });
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canEdit = can(user, "catalog.edit");
  const href = (p: number) =>
    `/app/products?${new URLSearchParams({ ...(search ? { search } : {}), page: String(p) })}`;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 py-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("products.title")}</h1>
        {canEdit && (
          <div className="flex gap-2">
            <Link href="/app/products/import" className={buttonVariants({ size: "lg", variant: "outline" })}>
              {t("products.import")}
            </Link>
            <Link href="/app/products/new" className={buttonVariants({ size: "lg" })}>
              {t("products.add")}
            </Link>
          </div>
        )}
      </div>
      <form className="flex gap-2" action="/app/products">
        <input
          name="search"
          defaultValue={search}
          placeholder={t("products.search")}
          aria-label={t("products.search")}
          className="h-12 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-base"
        />
        <button type="submit" className={buttonVariants({ size: "lg", variant: "outline" })}>
          {t("products.searchSubmit")}
        </button>
      </form>
      {result.items.length === 0 ? (
        <p className="text-neutral-500">{t("products.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.items.map((p) => (
            <li key={p.id} className="rounded-lg border p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-lg font-medium">{p.name}</p>
                  <p className="text-sm text-neutral-500">
                    {unit(p.unitCode)}
                    {p.isWeighed ? ` · ${t("products.weighed")}` : ""}
                    {p.isActive ? "" : ` · ${t("products.inactive")}`}
                  </p>
                  {p.barcodes.length > 0 && (
                    <p className="break-all font-mono text-sm text-neutral-500">{p.barcodes.join(", ")}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-lg font-semibold">{formatMoney(p.salePrice, t("money.suffix"))}</p>
                  {"avgCost" in p && p.avgCost !== undefined && (
                    <p className="text-sm text-neutral-500">
                      {t("products.cost")}: {formatMoney(p.avgCost, t("money.suffix"))}
                    </p>
                  )}
                </div>
              </div>
              {canEdit && (
                <Link href={`/app/products/${p.id}`} className="mt-2 inline-block text-sm underline underline-offset-4">
                  {t("products.edit")}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      <nav className="flex items-center justify-between gap-3 text-sm">
        {page > 1 ? <Link href={href(page - 1)}>{t("products.prev")}</Link> : <span />}
        <span className="text-neutral-500">{t("products.pageOf", { page, pages })}</span>
        {page < pages ? <Link href={href(page + 1)}>{t("products.next")}</Link> : <span />}
      </nav>
      <Link href="/app" className="text-sm underline underline-offset-4">
        {t("nav.home")}
      </Link>
    </main>
  );
}
