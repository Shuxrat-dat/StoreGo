import ExcelJS from "exceljs";
import { Client } from "pg";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { POST as importRoute } from "@/app/api/v1/products/import/route";
import { GET as templateRoute } from "@/app/api/v1/products/import/template/route";
import { GET as productsGet } from "@/app/api/v1/products/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { parseCsv } from "@/modules/catalog/csv";
import { getTestUrls } from "./test-env.cjs";

jest.setTimeout(60_000);

const { ownerUrl, dbName } = getTestUrls();
let db: Client;
let owner: { cookie: string; tenantId: string };

function jsonReq(path: string, cookie: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

async function registerOwner(login: string) {
  const res = await registerRoute(
    jsonReq("/api/v1/auth/register", "", {
      tenantName: `T ${login}`,
      storeName: "Store",
      fullName: "Owner",
      login,
      password: "correct-horse-battery",
    }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

// Сотрудник создаётся под владельцем БД (API пользователей появится позже) с готовой сессией.
async function staff(tenantId: string, role: "CASHIER" | "STOREKEEPER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, updated_at)
     VALUES ($1, $2, $3, $4, $5::role, now()) RETURNING id`,
    [tenantId, `${role}-${tenantId.slice(0, 6)}@example.com`, "x", role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query(
    "INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => 1))",
    [rows[0].id, tenantId, hashToken(token)],
  );
  return `session=${token}`;
}

function upload(cookie: string | undefined, name: string, content: BlobPart) {
  const form = new FormData();
  form.append("file", new File([content], name));
  return importRoute(
    new Request("http://localhost/api/v1/products/import", {
      method: "POST",
      headers: cookie ? { cookie } : {},
      body: form,
    }),
  );
}

const importCsv = (cookie: string, csv: string) => upload(cookie, "p.csv", csv);

async function listAll(cookie: string, query = "pageSize=100") {
  const res = await productsGet(new Request(`http://localhost/api/v1/products?${query}`, { headers: { cookie } }));
  return res.json();
}

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});

beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  owner = await registerOwner("owner@example.com");
});

afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

describe("парсер CSV", () => {
  it("кавычки, запятые в ячейках, переводы строк, BOM, разделители", () => {
    expect(parseCsv("﻿a;b\r\n\"x;1\";\"he said \"\"hi\"\"\"\r\n")).toEqual([
      ["a", "b"],
      ["x;1", "he said \"hi\""],
    ]);
    expect(parseCsv("a,b\n1,\"2\n3\"")).toEqual([["a", "b"], ["1", "2\n3"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("импорт: объём", () => {
  const big = (n: number) =>
    [
      "name;price;unit;barcode;category",
      ...Array.from({ length: n }, (_, i) => `Товар ${i + 1};${1000 + i};pcs;BC${100000 + i};Кат ${i % 7}`),
    ].join("\n");

  it("CSV на 350 товаров", async () => {
    const res = await importCsv(owner.cookie, big(350));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ created: 350, updated: 0, errors: [] });
    const list = await listAll(owner.cookie);
    expect(list.total).toBe(350);
    const { rows } = await db.query("SELECT count(*) c FROM categories");
    expect(rows[0].c).toBe("7"); // категории созданы один раз
  });

  it("XLSX на 350 товаров", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("products");
    ws.addRow(["Название", "Цена", "Единица", "Штрихкод", "Категория", "Весовой"]);
    for (let i = 0; i < 350; i++) {
      const weighed = i % 10 === 0;
      ws.addRow([`Товар ${i + 1}`, 1000 + i, weighed ? "кг" : "шт", `XL${100000 + i}`, "Бакалея", weighed ? "да" : ""]);
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());

    const res = await upload(owner.cookie, "products.xlsx", buffer);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ created: 350, updated: 0, errors: [] });
    const { rows } = await db.query("SELECT count(*) FILTER (WHERE is_weighed) w, count(*) c FROM products");
    expect(rows[0]).toEqual({ w: "35", c: "350" });
  });
});

describe("импорт: ошибки строк не ломают остальные", () => {
  it("ошибочные строки перечислены с номерами, верные сохранены", async () => {
    const csv = [
      "name;price;unit;barcode;weighed",
      "Хорошо 1;100;pcs;GOOD0001;", // 2
      ";100;pcs;;", // 3: нет названия
      "Цена;abc;pcs;;", // 4: неверная цена
      "Единица;100;xyz;;", // 5: неизвестная единица
      "Штрихкод;100;pcs;!!;", // 6: неверный штрихкод
      "Весовой штучный;100;pcs;;да", // 7: весовой без дробной единицы
      "Флаг;100;pcs;;может", // 8: неверное значение
      "",
      "Хорошо 2;200,50;шт;GOOD0002;нет", // 10
    ].join("\n");
    const res = await importCsv(owner.cookie, csv);
    const body = await res.json();
    expect(body.created).toBe(2);
    expect(body.updated).toBe(0);
    expect(body.errors.map((e: { row: number; code: string }) => [e.row, e.code])).toEqual([
      [3, "name_invalid"],
      [4, "price_invalid"],
      [5, "unit_unknown"],
      [6, "barcode_invalid"],
      [7, "weighed_unit"],
      [8, "weighed_invalid"],
    ]);
    const list = await listAll(owner.cookie);
    expect(list.items.map((p: { name: string; salePrice: string }) => [p.name, p.salePrice])).toEqual([
      ["Хорошо 1", "100.00"],
      ["Хорошо 2", "200.50"],
    ]);
  });

  it("категория из ошибочной строки не остаётся", async () => {
    const csv = ["name;price;unit;category;weighed", "Плохой;100;pcs;Призрак;да"].join("\n");
    const body = await (await importCsv(owner.cookie, csv)).json();
    expect(body.errors).toHaveLength(1);
    const { rows } = await db.query("SELECT count(*) c FROM categories");
    expect(rows[0].c).toBe("0");
  });
});

describe("импорт: обновление по штрихкоду", () => {
  it("повторный импорт обновляет товары, не создаёт дубли", async () => {
    await importCsv(owner.cookie, "name;price;barcode\nМолоко;1000;MILK0001\nХлеб;500;BREAD001");
    const body = await (
      await importCsv(owner.cookie, "name;price;barcode\nМолоко 3.2%;1200;MILK0001\nСыр;9000;CHEESE01")
    ).json();
    expect(body).toEqual({ created: 1, updated: 1, errors: [] });
    const list = await listAll(owner.cookie);
    expect(list.total).toBe(3);
    expect(list.items.find((p: { name: string }) => p.name === "Молоко 3.2%").salePrice).toBe("1200.00");
  });

  it("один штрихкод дважды в файле: вторая строка обновляет первую", async () => {
    const body = await (await importCsv(owner.cookie, "name;price;barcode\nA;1;SAME0001\nB;2;SAME0001")).json();
    expect(body).toEqual({ created: 1, updated: 1, errors: [] });
    const list = await listAll(owner.cookie);
    expect(list.items.map((p: { name: string }) => p.name)).toEqual(["B"]);
  });

  it("импорт не трогает товары другого магазина с тем же штрихкодом", async () => {
    const other = await registerOwner("other@example.com");
    await importCsv(other.cookie, "name;price;barcode\nЧужой;1;SHARED01");
    const body = await (await importCsv(owner.cookie, "name;price;barcode\nМой;5;SHARED01")).json();
    expect(body).toEqual({ created: 1, updated: 0, errors: [] });
    expect((await listAll(other.cookie)).items[0]).toMatchObject({ name: "Чужой", salePrice: "1.00" });
  });

  it("закупочная цена не импортируется", async () => {
    await importCsv(owner.cookie, "name;price;avgCost;cost\nA;100;999;999");
    expect((await listAll(owner.cookie)).items[0].avgCost).toBe("0.00");
  });
});

describe("импорт: формат файла", () => {
  it("русские заголовки, цена с пробелами и запятой, запятая как разделитель, весовой по умолчанию в кг", async () => {
    const csv = "Название,Цена,Весовой\n\"Сыр, твёрдый\",\"12 500,50\",да";
    const body = await (await importCsv(owner.cookie, csv)).json();
    expect(body).toEqual({ created: 1, updated: 0, errors: [] });
    expect((await listAll(owner.cookie)).items[0]).toMatchObject({
      name: "Сыр, твёрдый",
      salePrice: "12500.50",
      unitCode: "kg",
      isWeighed: true,
    });
  });

  it("нет обязательной колонки, неверное расширение, нет файла, пустой файл — 422", async () => {
    expect((await importCsv(owner.cookie, "name;unit\nA;pcs")).status).toBe(422);
    expect((await upload(owner.cookie, "p.txt", "name;price\nA;1")).status).toBe(422);
    expect((await importCsv(owner.cookie, "")).status).toBe(422);
    const noFile = await importRoute(
      new Request("http://localhost/api/v1/products/import", {
        method: "POST",
        headers: { cookie: owner.cookie },
        body: new FormData(),
      }),
    );
    expect(noFile.status).toBe(422);
    expect((await upload(owner.cookie, "p.xlsx", "not an xlsx")).status).toBe(422);
  });

  it("слишком много строк — 422", async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => `T${i};1`).join("\n");
    expect((await importCsv(owner.cookie, `name;price\n${rows}`)).status).toBe(422);
  });

  it("шаблон скачивается и сам импортируется без ошибок", async () => {
    const res = await templateRoute(new Request("http://localhost/x", { headers: { cookie: owner.cookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("products-template.csv");
    const text = await res.text();
    const body = await (await importCsv(owner.cookie, text)).json();
    expect(body).toEqual({ created: 2, updated: 0, errors: [] });
  });
});

describe("импорт: права", () => {
  it("без входа — 401; кассир и кладовщик — 403", async () => {
    expect((await upload(undefined, "p.csv", "name;price\nA;1")).status).toBe(401);
    for (const role of ["CASHIER", "STOREKEEPER"] as const) {
      const cookie = await staff(owner.tenantId, role);
      expect((await importCsv(cookie, "name;price\nA;1")).status).toBe(403);
    }
    expect((await listAll(owner.cookie)).total).toBe(0);
  });
});
