import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Client } from "pg";
import { MIN_OWNER_PASSWORD, resetOwnerPassword } from "./lib/owner";
import { askHidden } from "./lib/prompt";

// Сброс пароля владельца, если он забыт. Запускается на компьютере магазина или сервере: npm run owner:reset-password.
// Нужен доступ к .env с MIGRATION_DATABASE_URL, поэтому посторонний сбросить пароль не сможет. Пароль вводится без отображения.
async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Не задан MIGRATION_DATABASE_URL.");

  const rl = createInterface({ input: stdin, output: stdout });
  const login = await rl.question("Логин владельца (email или телефон +998…): ");
  rl.close();

  const password = await askHidden(`Новый пароль (не короче ${MIN_OWNER_PASSWORD} символов): `);
  const repeat = await askHidden("Повторите пароль: ");
  if (repeat !== password) throw new Error("Пароли не совпадают.");

  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const result = await resetOwnerPassword(db, { login, password });
    console.log(`Готово: пароль владельца «${result.login}» изменён, все его входы закрыты. Вход: /login`);
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
