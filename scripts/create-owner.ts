import "dotenv/config";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Client } from "pg";
import { createOwner, MIN_OWNER_PASSWORD, type OwnerInput } from "./lib/owner";
import { askHidden } from "./lib/prompt";

// Создаёт магазин и владельца (первый вход в магазин, когда /register закрыта).
// Запускается на компьютере магазина или сервере: npm run owner:create. Пароль вводится в терминале без отображения.
async function askInput(): Promise<OwnerInput> {
  const rl = createInterface({ input: stdin, output: stdout });
  const tenantName = await rl.question("Название компании: ");
  const storeName = (await rl.question("Название магазина (Enter — как компания): ")).trim() || tenantName;
  const fullName = await rl.question("Имя владельца: ");
  const login = await rl.question("Логин владельца (email или телефон +998…): ");
  rl.close();

  const password = await askHidden(`Пароль (не короче ${MIN_OWNER_PASSWORD} символов): `);
  const repeat = await askHidden("Повторите пароль: ");
  if (repeat !== password) throw new Error("Пароли не совпадают.");
  return { tenantName, storeName, fullName, login, password };
}

// --stdin: одна строка JSON { storeName, fullName, login, password } от мастера установки (installer/flash/setup.ps1).
function readInput(): OwnerInput {
  const raw = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, "")) as Omit<OwnerInput, "tenantName">;
  return { ...raw, tenantName: raw.storeName };
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Не задан MIGRATION_DATABASE_URL.");
  const input = process.argv.includes("--stdin") ? readInput() : await askInput();

  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const result = await createOwner(db, input);
    console.log(`Готово: магазин «${input.storeName}» создан, владелец «${result.login}». Вход: /login`);
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
