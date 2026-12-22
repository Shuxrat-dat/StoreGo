import { isActive, navFor, type NavItem } from "@/components/shell/nav";
import { NAV_ICONS } from "@/components/shell/nav-icons";
import { shellMessages } from "@/lib/i18n/shell-messages";
import type { Role } from "@/lib/permissions";

const keys = (role: Role) => navFor({ id: `${role}-1`, role }).map((i) => i.key);

describe("разделы кабинета по ролям", () => {
  it("владелец видит всё", () => {
    expect(keys("OWNER")).toEqual(["home", "receipts", "reports", "products", "catalog", "stock", "customers", "staff", "refunds", "loyalty", "notifications", "equipment", "audit", "plan"]);
  });

  it("администратор: всё, кроме прав на возвраты", () => {
    expect(keys("ADMIN")).toEqual(["home", "receipts", "reports", "products", "catalog", "stock", "customers", "staff", "notifications", "equipment", "audit", "plan"]);
  });

  it("касса — отдельное приложение: в меню кабинета её нет ни у одной роли", () => {
    for (const role of ["OWNER", "ADMIN", "STOREKEEPER", "CASHIER"] as const) {
      expect(navFor({ id: `${role}-1`, role }).some((i) => i.href.startsWith("/pos") || i.href === "/app/kassa")).toBe(false);
    }
  });

  it("кладовщик: товары, склад, Telegram; без чеков", () => {
    expect(keys("STOREKEEPER")).toEqual(["home", "products", "stock", "notifications"]);
  });

  it("клиентская база и монеты на START помечены тарифом BUSINESS, на BUSINESS и PRO — без пометки", () => {
    const owner = { id: "o", role: "OWNER" as const };
    const locked = (plan: "START" | "BUSINESS" | "PRO") => navFor(owner, plan).filter((i) => i.locked).map((i) => [i.key, i.locked]);
    expect(locked("START")).toEqual([["customers", "BUSINESS"], ["loyalty", "BUSINESS"]]);
    expect(locked("BUSINESS")).toEqual([]);
    expect(locked("PRO")).toEqual([]);
    // Без тарифа пометок нет, раздел остаётся в меню.
    expect(navFor(owner).some((i) => i.key === "customers" && !i.locked)).toBe(true);
  });

  it("у каждого раздела есть иконка, подписи, описание и корректная ссылка", () => {
    const ru = shellMessages.ru as Record<string, string>;
    for (const item of navFor({ id: "o", role: "OWNER" })) {
      expect(NAV_ICONS[item.key]).toBeDefined();
      expect(item.href.startsWith("/app")).toBe(true);
      expect(ru[`nav.${item.key}`]).toBeTruthy();
      if (item.key !== "home") expect(ru[`tile.${item.key}`]).toBeTruthy();
    }
  });
});

describe("подсветка раздела", () => {
  const item = (href: string): NavItem => ({ key: "products", href, group: "accounting" });
  it("главная только на своей странице", () => {
    expect(isActive("/app", item("/app"))).toBe(true);
    expect(isActive("/app/products", item("/app"))).toBe(false);
  });
  it("раздел активен на вложенных страницах, но не на соседних", () => {
    expect(isActive("/app/products", item("/app/products"))).toBe(true);
    expect(isActive("/app/products/import", item("/app/products"))).toBe(true);
    expect(isActive("/app/productsx", item("/app/products"))).toBe(false);
    expect(isActive("/app/settings/refunds", item("/app/settings/notifications"))).toBe(false);
  });
});

describe("словарь панели", () => {
  it("ru и uz-Latn: одинаковые ключи и подстановки", () => {
    const ru = shellMessages.ru as Record<string, string>;
    const uz = shellMessages["uz-Latn"] as Record<string, string>;
    expect(Object.keys(uz).sort()).toEqual(Object.keys(ru).sort());
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(ru)) expect(vars(uz[key])).toEqual(vars(ru[key]));
  });
});
