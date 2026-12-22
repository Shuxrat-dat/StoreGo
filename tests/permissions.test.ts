import {
  ACTIONS,
  assertCan,
  can,
  omitCostFields,
  permissionsFor,
  type Action,
  type Actor,
  type Role,
} from "@/lib/permissions";

const actor = (role: Role, id = `${role}-1`): Actor => ({ id, role });

// Безусловные права по матрице (docs/REQUIREMENTS.md). Записано независимо от кода.
const UNCONDITIONAL: Record<Role, Action[]> = {
  OWNER: ["sales.create", "shift.manage", "catalog.view", "catalog.edit", "catalog.quickCreate", "stock.manage", "stock.stocktakePost", "suppliers.pay", "cost.view", "revenue.view", "profit.view", "users.manage", "audit.view", "notifications.receive", "notifications.manage", "sales.refund", "sales.priceOverride", "sales.debt", "printer.manage", "customers.use", "customers.edit"],
  ADMIN: ["sales.create", "shift.manage", "catalog.view", "catalog.edit", "catalog.quickCreate", "stock.manage", "stock.stocktakePost", "suppliers.pay", "cost.view", "revenue.view", "audit.view", "notifications.receive", "notifications.manage", "sales.refund", "sales.priceOverride", "sales.debt", "printer.manage", "customers.use", "customers.edit"],
  STOREKEEPER: ["catalog.view", "stock.manage", "cost.view"],
  CASHIER: ["sales.create", "shift.manage", "catalog.view", "catalog.quickCreate", "customers.use"],
};

describe("can(): безусловные права по ролям", () => {
  for (const role of Object.keys(UNCONDITIONAL) as Role[]) {
    for (const action of ACTIONS) {
      const expected = UNCONDITIONAL[role].includes(action);
      it(`${role} ${expected ? "может" : "не может"} ${action}`, () => {
        expect(can(actor(role), action)).toBe(expected);
      });
    }
  }
});

describe("can(): условные права", () => {
  it("кассир видит выручку только своей смены", () => {
    const cashier = actor("CASHIER", "c1");
    expect(can(cashier, "revenue.view", { shiftOwnerId: "c1" })).toBe(true);
    expect(can(cashier, "revenue.view", { shiftOwnerId: "c2" })).toBe(false);
    expect(can(cashier, "revenue.view")).toBe(false);
  });

  it("кладовщик не видит выручку даже по своей смене", () => {
    const sk = actor("STOREKEEPER", "s1");
    expect(can(sk, "revenue.view", { shiftOwnerId: "s1" })).toBe(false);
  });

  it("админ видит прибыль только если владелец включил настройку", () => {
    const admin = actor("ADMIN");
    expect(can(admin, "profit.view")).toBe(false);
    expect(can(admin, "profit.view", { adminProfitEnabled: false })).toBe(false);
    expect(can(admin, "profit.view", { adminProfitEnabled: true })).toBe(true);
  });

  it("настройка прибыли не даёт прав кладовщику и кассиру", () => {
    for (const role of ["STOREKEEPER", "CASHIER"] as const) {
      expect(can(actor(role), "profit.view", { adminProfitEnabled: true })).toBe(false);
    }
  });

  it("админ управляет только кассирами и кладовщиками", () => {
    const admin = actor("ADMIN");
    expect(can(admin, "users.manage", { targetRole: "CASHIER" })).toBe(true);
    expect(can(admin, "users.manage", { targetRole: "STOREKEEPER" })).toBe(true);
    expect(can(admin, "users.manage", { targetRole: "ADMIN" })).toBe(false);
    expect(can(admin, "users.manage", { targetRole: "OWNER" })).toBe(false);
    expect(can(admin, "users.manage")).toBe(false);
  });

  it("владелец управляет любыми пользователями", () => {
    for (const targetRole of ["OWNER", "ADMIN", "STOREKEEPER", "CASHIER"] as const) {
      expect(can(actor("OWNER"), "users.manage", { targetRole })).toBe(true);
    }
  });

  it("кладовщик и кассир не управляют пользователями", () => {
    for (const role of ["STOREKEEPER", "CASHIER"] as const) {
      expect(can(actor(role), "users.manage", { targetRole: "CASHIER" })).toBe(false);
    }
  });
});

describe("notifications.receive: кладовщику нужно разрешение владельца", () => {
  it("кладовщик получает уведомления только с разрешением", () => {
    expect(can(actor("STOREKEEPER"), "notifications.receive")).toBe(false);
    expect(can(actor("STOREKEEPER"), "notifications.receive", { notificationsGranted: true })).toBe(true);
  });
  it("кассир не получает уведомления даже с разрешением", () => {
    expect(can(actor("CASHIER"), "notifications.receive", { notificationsGranted: true })).toBe(false);
  });
  it("управляют получателями владелец и администратор, но не кладовщик и кассир", () => {
    expect(can(actor("OWNER"), "notifications.manage")).toBe(true);
    expect(can(actor("ADMIN"), "notifications.manage")).toBe(true);
    expect(can(actor("STOREKEEPER"), "notifications.manage", { notificationsGranted: true })).toBe(false);
    expect(can(actor("CASHIER"), "notifications.manage")).toBe(false);
    // Принтер чеков: тестовая печать и ящик — только владелец и администратор.
    expect(can(actor("OWNER"), "printer.manage")).toBe(true);
    expect(can(actor("ADMIN"), "printer.manage")).toBe(true);
    expect(can(actor("STOREKEEPER"), "printer.manage")).toBe(false);
    expect(can(actor("CASHIER"), "printer.manage")).toBe(false);
  });
});

describe("sales.refund: кассиру нужно разрешение владельца", () => {
  it("владелец и администратор оформляют возвраты всегда", () => {
    expect(can(actor("OWNER"), "sales.refund")).toBe(true);
    expect(can(actor("ADMIN"), "sales.refund")).toBe(true);
  });
  it("кассир — только с разрешением, кладовщик — никогда", () => {
    expect(can(actor("CASHIER"), "sales.refund")).toBe(false);
    expect(can(actor("CASHIER"), "sales.refund", { refundGranted: true })).toBe(true);
    expect(can(actor("STOREKEEPER"), "sales.refund", { refundGranted: true })).toBe(false);
  });
});

describe("sales.priceOverride: ручная цена, кассиру нужно разрешение владельца (G3)", () => {
  it("владелец и администратор меняют цену всегда; кассир — только с разрешением; кладовщик — никогда", () => {
    expect(can(actor("OWNER"), "sales.priceOverride")).toBe(true);
    expect(can(actor("ADMIN"), "sales.priceOverride")).toBe(true);
    expect(can(actor("CASHIER"), "sales.priceOverride")).toBe(false);
    expect(can(actor("CASHIER"), "sales.priceOverride", { priceOverrideGranted: true })).toBe(true);
    expect(can(actor("CASHIER"), "sales.priceOverride", { refundGranted: true })).toBe(false);
    expect(can(actor("STOREKEEPER"), "sales.priceOverride", { priceOverrideGranted: true })).toBe(false);
  });
});

describe("sales.debt: продажа в долг, кассиру нужно разрешение владельца (H1)", () => {
  it("владелец и администратор — всегда; кассир — только с разрешением; кладовщик — никогда", () => {
    expect(can(actor("OWNER"), "sales.debt")).toBe(true);
    expect(can(actor("ADMIN"), "sales.debt")).toBe(true);
    expect(can(actor("CASHIER"), "sales.debt")).toBe(false);
    expect(can(actor("CASHIER"), "sales.debt", { debtGranted: true })).toBe(true);
    expect(can(actor("CASHIER"), "sales.debt", { priceOverrideGranted: true })).toBe(false);
    expect(can(actor("STOREKEEPER"), "sales.debt", { debtGranted: true })).toBe(false);
  });
});

describe("assertCan()", () => {
  it("бросает FORBIDDEN для запрещённого действия", () => {
    expect(() => assertCan(actor("CASHIER"), "stock.manage")).toThrow(
      expect.objectContaining({ code: "FORBIDDEN" }),
    );
  });

  it("не бросает для разрешённого", () => {
    expect(() => assertCan(actor("STOREKEEPER"), "stock.manage")).not.toThrow();
  });
});

describe("permissionsFor()", () => {
  it("отдаёт действия роли (с условными: своя смена, кассиры/кладовщики)", () => {
    expect(permissionsFor(actor("CASHIER"))).toEqual(["sales.create", "shift.manage", "catalog.view", "catalog.quickCreate", "revenue.view", "customers.use"]);
    expect(permissionsFor(actor("ADMIN"))).toEqual([
      "sales.create", "shift.manage", "catalog.view", "catalog.edit", "catalog.quickCreate", "stock.manage", "stock.stocktakePost", "suppliers.pay",
      "cost.view", "revenue.view", "users.manage", "audit.view", "notifications.receive", "notifications.manage", "sales.refund", "sales.priceOverride", "sales.debt", "printer.manage", "customers.use", "customers.edit",
    ]);
    expect(permissionsFor(actor("OWNER"))).toEqual([...ACTIONS]);
    expect(permissionsFor(actor("STOREKEEPER"))).toEqual(["catalog.view", "stock.manage", "cost.view"]);
  });
});

describe("omitCostFields()", () => {
  const row = { id: "p1", name: "Молоко", salePrice: "12000.00", avgCost: "9000.00", unitCost: "8800.00", costAtSale: "9000.00" };

  it("убирает закупочные цены для кассира", () => {
    const out = omitCostFields(actor("CASHIER"), row);
    expect(out).toEqual({ id: "p1", name: "Молоко", salePrice: "12000.00" });
    expect(row.avgCost).toBe("9000.00"); // исходная строка не меняется
  });

  it("оставляет их владельцу, админу и кладовщику", () => {
    for (const role of ["OWNER", "ADMIN", "STOREKEEPER"] as const) {
      expect(omitCostFields(actor(role), row)).toEqual(row);
    }
  });
});
