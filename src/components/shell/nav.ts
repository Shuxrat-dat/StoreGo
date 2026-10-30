import { can, type Actor } from "@/lib/permissions";

// Разделы кабинета и кому они видны. Касса — отдельное приложение (/pos, D66), в меню кабинета её нет. Показываются только существующие страницы и только по праву роли:
// мёртвых пунктов нет. Права проверяются и на сервере; здесь — только показ.
export type NavKey = "home" | "receipts" | "products" | "catalog" | "stock" | "staff" | "refunds" | "notifications" | "printer" | "plan";
export type NavGroup = "work" | "accounting" | "admin";
export type NavItem = { key: NavKey; href: string; group: NavGroup };

export const NAV_GROUPS: NavGroup[] = ["work", "accounting", "admin"];

const ITEMS: (NavItem & { allowed: (a: Actor) => boolean })[] = [
  { key: "home", href: "/app", group: "work", allowed: () => true },
  { key: "receipts", href: "/app/receipts", group: "work", allowed: (a) => can(a, "revenue.view", { shiftOwnerId: a.id }) },
  { key: "products", href: "/app/products", group: "accounting", allowed: (a) => can(a, "catalog.view") },
  { key: "catalog", href: "/app/catalog", group: "accounting", allowed: (a) => can(a, "catalog.edit") },
  { key: "stock", href: "/app/stock", group: "accounting", allowed: (a) => can(a, "stock.manage") },
  { key: "staff", href: "/app/staff", group: "admin", allowed: (a) => can(a, "users.manage", { targetRole: "CASHIER" }) },
  { key: "refunds", href: "/app/settings/refunds", group: "admin", allowed: (a) => a.role === "OWNER" },
  { key: "notifications", href: "/app/settings/notifications", group: "admin", allowed: (a) => can(a, "notifications.manage") || a.role === "STOREKEEPER" },
  { key: "printer", href: "/app/settings/printer", group: "admin", allowed: (a) => can(a, "printer.manage") },
  { key: "plan", href: "/app/settings/plan", group: "admin", allowed: (a) => can(a, "users.manage", { targetRole: "CASHIER" }) },
];

export function navFor(actor: Actor): NavItem[] {
  return ITEMS.filter((i) => i.allowed(actor)).map(({ key, href, group }) => ({ key, href, group }));
}

// Подсветка раздела: «Главная» только на своей странице, остальные — и на вложенных (/app/products/import).
export function isActive(pathname: string, item: NavItem): boolean {
  if (item.href === "/app") return pathname === "/app";
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
