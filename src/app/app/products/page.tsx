import { Package, Search } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { ProductThumb } from "@/components/kassa/product-thumb";
import { Badge, Card, EmptyState, PageBody, PageHeader } from "@/components/ui/page";
import { formatMoney } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { quickaddTranslate } from "@/lib/i18n/quickadd-messages";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { BaseLoader } from "@/components/products/base-loader";
import { ProductRemove } from "@/components/catalog/product-remove";
import { getBaseInfo } from "@/modules/catalog/base-import";
import { listProducts } from "@/modules/catalog/service";

export default async function ProductsPage({ searchParams }: PageProps<"/app/products">) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { t, unit, locale } = await getT();

  const sp = await searchParams;
  const search = typeof sp.search === "string" ? sp.search : "";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : "1") || 1);
  // Фильтры «Без цены» и «Архив» (G2) взаимоисключающие.
  const archived = sp.archived === "true";
  const noPrice = !archived && sp.noPrice === "true";
  const result = await listProducts(user, { search: search || undefined, page, noPrice: noPrice ? "true" : undefined, archived: archived ? "true" : undefined });
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const canEdit = can(user, "catalog.edit");
  const baseAvailable = canEdit ? (await getBaseInfo(user)).available : 0;
  const href = (p: number) => `/app/products?${new URLSearchParams({ ...(search ? { search } : {}), ...(noPrice ? { noPrice: "true" } : {}), ...(archived ? { archived: "true" } : {}), page: String(p) })}`;
  const outline = buttonVariants({ size: "lg", variant: "outline", className: "h-11" });

  return (
    <PageBody>
      <PageHeader
        title={t("products.title")}
        actions={
          canEdit && (
            <>
              <Link href="/app/products/import" className={outline}>
                {t("products.import")}
              </Link>
              <Link href="/app/products/new" className={outline}>
                {quickaddTranslate(locale, "panel.advanced")}
              </Link>
              <Link href="/app/products/quick" className={buttonVariants({ size: "lg", className: "h-11" })}>
                {quickaddTranslate(locale, "panel.open")}
              </Link>
            </>
          )
        }
      />

      {baseAvailable > 0 && (
        <Card>
          <p className="mb-3 text-sm text-pos-muted">{t("products.base.hint", { count: baseAvailable })}</p>
          <BaseLoader
            available={baseAvailable}
            labels={{
              load: t("products.base.load"),
              confirm: t("products.base.confirm", { count: baseAvailable }),
              running: t("products.base.running"),
              done: t("products.base.done"),
              error: t("products.base.error"),
              busy: t("products.base.busy"),
            }}
          />
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        <Link href={`/app/products${search ? `?${new URLSearchParams({ search })}` : ""}`} className={buttonVariants({ variant: noPrice || archived ? "outline" : "default", className: "h-10" })}>
          {t("products.filter.all")}
        </Link>
        <Link href={`/app/products?${new URLSearchParams({ ...(search ? { search } : {}), noPrice: "true" })}`} className={buttonVariants({ variant: noPrice ? "default" : "outline", className: "h-10" })}>
          {t("products.filter.noPrice")}
        </Link>
        {canEdit && (
          <Link href={`/app/products?${new URLSearchParams({ ...(search ? { search } : {}), archived: "true" })}`} className={buttonVariants({ variant: archived ? "default" : "outline", className: "h-10" })}>
            {t("products.filter.archive")}
          </Link>
        )}
      </div>

      <Card>
        <form className="flex flex-col gap-2 sm:flex-row" action="/app/products">
          {noPrice && <input type="hidden" name="noPrice" value="true" />}
          {archived && <input type="hidden" name="archived" value="true" />}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-pos-muted" aria-hidden />
            <input
              name="search"
              defaultValue={search}
              placeholder={t("products.search")}
              aria-label={t("products.search")}
              className="h-11 w-full min-w-0 rounded-xl border border-input bg-background pl-9 pr-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
          <button type="submit" className={outline}>
            {t("products.searchSubmit")}
          </button>
        </form>
      </Card>

      {result.items.length === 0 ? (
        <Card>
          <EmptyState icon={Package} title={t("products.empty")} />
        </Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {result.items.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 rounded-2xl border border-pos-line bg-white p-4 shadow-pos-card">
              <div className="flex items-start justify-between gap-3">
                <ProductThumb name={p.name} src={p.imageUrl} sizes="56px" className="size-14 rounded-lg" letterClass="text-xl" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{p.name}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge>{unit(p.unitCode)}</Badge>
                    {p.isWeighed && <Badge tone="info">{t("products.weighed")}</Badge>}
                    {p.archivedAt ? <Badge tone="warning">{t("products.archived")}</Badge> : !p.isActive && <Badge tone="danger">{t("products.inactive")}</Badge>}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  {Number(p.salePrice) > 0 ? (
                    <p className="text-lg font-bold tabular-nums">{formatMoney(p.salePrice, t("money.suffix"))}</p>
                  ) : (
                    <Badge tone="warning">{t("products.noPrice")}</Badge>
                  )}
                  {"avgCost" in p && p.avgCost !== undefined && (
                    <p className="text-sm text-pos-muted">
                      {t("products.cost")}: {formatMoney(p.avgCost, t("money.suffix"))}
                    </p>
                  )}
                </div>
              </div>
              {p.barcodes.length > 0 && <p className="break-all font-mono text-xs text-pos-muted">{p.barcodes.join(", ")}</p>}
              {canEdit && (
                <div className="flex flex-wrap items-start gap-2">
                  {!p.archivedAt && (
                    <Link href={`/app/products/${p.id}`} className={outline}>
                      {t("products.edit")}
                    </Link>
                  )}
                  <ProductRemove productId={p.id} name={p.name} archived={!!p.archivedAt} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <nav className="flex items-center justify-between gap-3">
        {page > 1 ? (
          <Link href={href(page - 1)} className={outline}>
            {t("products.prev")}
          </Link>
        ) : (
          <span />
        )}
        <span className="text-sm text-pos-muted">{t("products.pageOf", { page, pages })}</span>
        {page < pages ? (
          <Link href={href(page + 1)} className={outline}>
            {t("products.next")}
          </Link>
        ) : (
          <span />
        )}
      </nav>
    </PageBody>
  );
}
