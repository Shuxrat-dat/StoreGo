import { isActive, navFor, type NavItem } from "@/components/shell/nav";
import { NAV_ICONS } from "@/components/shell/nav-icons";
import { shellMessages } from "@/lib/i18n/shell-messages";
import type { Role } from "@/lib/permissions";

const keys = (role: Role) => navFor({ id: `${role}-1`, role }).map((i) => i.key);

describe("разделы кабинета по ролям", () => {
  it("владелец видит всё", () => {
    expect(keys("OWNER")).toEqual(["home", "kassa", "receipts", "products", "catalog", "stock", "staff", "refunds", "notifications", "printer"]);
  });

  it("администратор: всё, кроме прав на возвраты", () => {
    expect(keys("ADMIN")).toEqual(["home", "kassa", "receipts", "products", "catalog", "stock", "staff", "notifications", "printer"]);
  });

  it("кассир: касса, свои чеки, товары; без склада, сотрудников и настроек", () => {
    expect(keys("CASHIER")).toEqual(["home", "kassa", "receipts", "products"]);
  });

  it("кладовщик: товары, склад, Telegram; без кассы и чеков", () => {
    expect(keys("STOREKEEPER")).toEqual(["home", "products", "stock", "notifications"]);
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
