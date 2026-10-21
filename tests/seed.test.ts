import { spawnSync } from "node:child_process";
import { DEMO_PRODUCTS, demoBarcode } from "../prisma/demo-products";

// Запуск seed в отдельном процессе: защита срабатывает до подключения к БД.
function runSeed(env: Record<string, string | undefined>) {
  return spawnSync("npx", ["tsx", "prisma/seed.ts"], {
    env: { ...process.env, ...env },
    encoding: "utf8",
    shell: true,
    timeout: 60_000,
  });
}

describe("dev-seed не запускается в production (T16)", () => {
  it("NODE_ENV=production — отказ даже при ALLOW_DEV_SEED=true", () => {
    const r = runSeed({ NODE_ENV: "production", ALLOW_DEV_SEED: "true" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Seed запрещён");
  });

  it("без ALLOW_DEV_SEED=true — отказ", () => {
    const r = runSeed({ NODE_ENV: "development", ALLOW_DEV_SEED: "false" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Seed запрещён");
  });
});

describe("демо-товары", () => {
  it("штрихкоды уникальны, начинаются с 20 и имеют верную контрольную цифру EAN-13", () => {
    const codes = DEMO_PRODUCTS.map((_, i) => demoBarcode(i));
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(/^20\d{11}$/);
      const sum = code
        .slice(0, 12)
        .split("")
        .reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
      expect(Number(code[12])).toBe((10 - (sum % 10)) % 10);
    }
  });

  it("цены и количества в формате API, продажа дороже закупки", () => {
    for (const p of DEMO_PRODUCTS) {
      expect(p.salePrice).toMatch(/^\d+$/);
      expect(p.qty).toMatch(/^\d+$/);
      expect(Number(p.salePrice)).toBeGreaterThan(Number(p.unitCost));
    }
  });
});
