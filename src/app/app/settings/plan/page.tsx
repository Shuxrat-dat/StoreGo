import { Check, Minus } from "lucide-react";
import { redirect } from "next/navigation";
import { Badge, Card, PageBody, PageHeader } from "@/components/ui/page";
import { getShellT } from "@/lib/i18n/shell-server";
import { can } from "@/lib/permissions";
import { getSessionUser } from "@/lib/session";
import { getPlanSummary } from "@/modules/tenants/service";

// Тариф магазина: текущий тариф, сколько занято и таблица «что входит». Владелец и администратор.
export default async function PlanPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!can(user, "users.manage", { targetRole: "CASHIER" })) redirect("/app");
  const { t } = await getShellT();
  const summary = await getPlanSummary(user);

  const limitText = (max: number | null) => (max === null ? t("plan.noLimit") : t("plan.upTo", { count: max }));
  const usage = (used: number, max: number | null) => (max === null ? t("plan.unlimited", { used }) : t("plan.of", { used, max }));
  const current = summary.plans.find((p) => p.plan === summary.plan)!;
  const yesNo = (on: boolean) =>
    on ? (
      <span className="inline-flex items-center gap-1 font-semibold text-pos-success">
        <Check className="size-4" aria-hidden />
        {t("plan.yes")}
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-pos-muted">
        <Minus className="size-4" aria-hidden />
        {t("plan.no")}
      </span>
    );

  return (
    <PageBody width="md">
      <PageHeader title={t("plan.title")} description={t("plan.change")} />
      <Card title={t("plan.current")}>
        <p className="text-2xl font-bold">
          {summary.plan} <span className="text-base font-medium text-pos-muted">· {t(`plan.name.${summary.plan}`)}</span>
        </p>
        <h3 className="mb-2 mt-5 text-sm font-semibold text-pos-muted">{t("plan.usage.title")}</h3>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl bg-pos-tint p-3">
            <dt className="text-sm text-pos-muted">{t("plan.usage.staff")}</dt>
            <dd className="text-lg font-bold">{usage(summary.usage.staff, current.staffLimit)}</dd>
          </div>
          <div className="rounded-xl bg-pos-tint p-3">
            <dt className="text-sm text-pos-muted">{t("plan.usage.registers")}</dt>
            <dd className="text-lg font-bold">{usage(summary.usage.registers, current.registersLimit)}</dd>
          </div>
        </dl>
      </Card>
      <Card title={t("plan.compare")}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="border-b border-pos-line">
                <th className="py-2 pr-3" />
                {summary.plans.map((p) => (
                  <th key={p.plan} className="px-3 py-2 align-bottom">
                    <div className="font-bold">{p.plan}</div>
                    <div className="font-normal text-pos-muted">{t(`plan.name.${p.plan}`)}</div>
                    {p.plan === summary.plan && <Badge>{t("plan.badge.current")}</Badge>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="[&>tr]:border-b [&>tr]:border-pos-line">
              <tr>
                <th scope="row" className="py-3 pr-3 font-medium">{t("plan.row.pos")}</th>
                {summary.plans.map((p) => (
                  <td key={p.plan} className="px-3 py-3">{yesNo(true)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row" className="py-3 pr-3 font-medium">{t("plan.row.staff")}</th>
                {summary.plans.map((p) => (
                  <td key={p.plan} className="px-3 py-3">{limitText(p.staffLimit)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row" className="py-3 pr-3 font-medium">{t("plan.row.registers")}</th>
                {summary.plans.map((p) => (
                  <td key={p.plan} className="px-3 py-3">{limitText(p.registersLimit)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row" className="py-3 pr-3 font-medium">{t("plan.row.customers")}</th>
                {summary.plans.map((p) => (
                  <td key={p.plan} className="px-3 py-3">{yesNo(p.features.customers)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row" className="py-3 pr-3 font-medium">{t("plan.row.storefront")}</th>
                {summary.plans.map((p) => (
                  <td key={p.plan} className="px-3 py-3">{yesNo(p.features.storefront)}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </PageBody>
  );
}
