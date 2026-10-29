import { readFileSync } from "node:fs";
import path from "node:path";
import { canUseOffice, canUsePos, homePathFor, safeNext } from "@/lib/app-home";
import type { Role } from "@/lib/permissions";

const actor = (role: Role) => ({ id: `${role}-1`, role });
const src = (file: string) =>
  readFileSync(path.join(__dirname, "..", "src", file), "utf8");

describe("два приложения: Касса (/pos) и Кабинет (/app)", () => {
  it("после входа: кассир — в кассу, остальные — в кабинет", () => {
    expect(homePathFor(actor("CASHIER"))).toBe("/pos");
    expect(homePathFor(actor("OWNER"))).toBe("/app");
    expect(homePathFor(actor("ADMIN"))).toBe("/app");
    expect(homePathFor(actor("STOREKEEPER"))).toBe("/app");
  });

  it("кабинет закрыт только кассиру, касса закрыта только кладовщику", () => {
    expect(canUseOffice(actor("CASHIER"))).toBe(false);
    expect(canUsePos(actor("STOREKEEPER"))).toBe(false);
    for (const role of ["OWNER", "ADMIN"] as const) {
      expect(canUseOffice(actor(role))).toBe(true);
      expect(canUsePos(actor(role))).toBe(true);
    }
    expect(canUsePos(actor("CASHIER"))).toBe(true);
  });

  it("адрес возврата после входа: только свои разделы", () => {
    expect(safeNext("/pos")).toBe("/pos");
    expect(safeNext("/pos/receipts")).toBe("/pos/receipts");
    expect(safeNext("/app/products")).toBe("/app/products");
    for (const bad of [
      null,
      undefined,
      "",
      "https://evil.example",
      "//evil.example",
      "/posx",
      "/apple",
      "/admin",
      "/pos\\..\\x",
    ]) {
      expect(safeNext(bad)).toBeNull();
    }
  });

  it("проверки стоят на сервере: макеты /app и /pos перенаправляют, старый адрес ведёт в кассу", () => {
    expect(src("app/app/layout.tsx")).toContain(
      "if (!canUseOffice(user)) redirect(POS_HOME)",
    );
    expect(src("app/pos/layout.tsx")).toContain(
      "if (!canUsePos(user)) redirect(OFFICE_HOME)",
    );
    expect(src("app/app/kassa/page.tsx")).toContain("redirect(POS_HOME)");
    // Страница выполняется параллельно с макетом, поэтому проверяет сама.
    expect(src("app/pos/receipts/page.tsx")).toContain(
      "if (!canUsePos(user)) redirect(OFFICE_HOME)",
    );
  });

  it("меню кассы не ведёт в кабинет", () => {
    expect(src("components/kassa/sidebar.tsx")).not.toMatch(/href: "\/app/);
  });
});
