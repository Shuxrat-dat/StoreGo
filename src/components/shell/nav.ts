import { can, type Actor } from "@/lib/permissions";
import { FEATURE_MIN_PLAN, hasFeature, type Feature, type Plan } from "@/lib/plans";

// Разделы кабинета и кому они видны. Касса — отдельное приложение (/pos, D66), в меню кабинета её нет. Показываются только существующие страницы и только по праву роли:
// мёртвых пунктов нет. Права проверяются и на сервере; здесь — только показ.
export type NavKey = "home" | "receipts" | "reports" | "products" | "catalog" | "stock" | "customers" | "staff" | "refunds" | "loyalty" | "notifications" | "equipment" | "audit" | "plan";
export type NavGroup = "work" | "accounting" | "admin";
// locked — тариф магазина не включает раздел: пункт виден с пометкой, внутри страницы — «доступно на тарифе …». Сервер проверяет тариф сам.
export type NavItem = { key: NavKey; href: string; group: NavGroup; locked?: Plan };

export const NAV_GROUPS: NavGroup[] = ["work", "accounting", "admin"];

const ITEMS: (Omit<NavItem, "locked"> & { allowed: (a: Actor) => boolean; feature?: Feature })[] = [
  { key: "home", href: "/app", group: "work", allowed: () => true },
  { key: "receipts", href: "/app/receipts", group: "work", allowed: (a) => can(a, "revenue.view", { shiftOwnerId: a.id }) },
  { key: "reports", href: "/app/reports", group: "work", allowed: (a) => can(a, "revenue.view") },
  { key: "products", href: "/app/products", group: "accounting", allowed: (a) => can(a, "catalog.view") },
  { key: "catalog", href: "/app/catalog", group: "accounting", allowed: (a) => can(a, "catalog.edit") },
  { key: "stock", href: "/app/stock", group: "accounting", allowed: (a) => can(a, "stock.manage") },
  { key: "customers", href: "/app/customers", group: "accounting", allowed: (a) => can(a, "customers.edit"), feature: "customers" },
  { key: "staff", href: "/app/staff", group: "admin", allowed: (a) => can(a, "users.manage", { targetRole: "CASHIER" }) },
  { key: "refunds", href: "/app/settings/refunds", group: "admin", allowed: (a) => a.role === "OWNER" },
  { key: "loyalty", href: "/app/settings/loyalty", group: "admin", allowed: (a) => a.role === "OWNER", feature: "customers" },
  { key: "notifications", href: "/app/settings/notifications", group: "admin", allowed: (a) => can(a, "notifications.manage") || a.role === "STOREKEEPER" },
  { key: "equipment", href: "/app/equipment", group: "admin", allowed: (a) => can(a, "printer.manage") },
  { key: "audit", href: "/app/audit", group: "admin", allowed: (a) => can(a, "audit.view") },
  { key: "plan", href: "/app/settings/plan", group: "admin", allowed: (a) => can(a, "users.manage", { targetRole: "CASHIER" }) },
];

// plan не передан — пометок о тарифе нет (тесты, места без тарифа).
export function navFor(actor: Actor, plan?: Plan): NavItem[] {
  return ITEMS.filter((i) => i.allowed(actor)).map(({ key, href, group, feature }) => ({
    key,
    href,
    group,
    ...(plan && feature && !hasFeature(plan, feature) ? { locked: FEATURE_MIN_PLAN[feature] } : {}),
  }));
}

// Подсветка раздела: «Главная» только на своей странице, остальные — и на вложенных (/app/products/import).
export function isActive(pathname: string, item: NavItem): boolean {
  if (item.href === "/app") return pathname === "/app";
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
