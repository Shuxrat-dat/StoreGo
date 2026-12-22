import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { hash } from "@node-rs/argon2";
import { Client } from "pg";

// Создаёт администратора продукта. Запускается только на сервере, под владельцем схемы
// (MIGRATION_DATABASE_URL). Пароль вводится в терминале без отображения, нигде не сохраняется
// и не передаётся аргументами. Существующий администратор не перезаписывается.
const ARGON2ID = 2;
const MIN_PASSWORD_LENGTH = 12;

function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(new Error("Нужен интерактивный терминал для ввода пароля."));
      return;
    }
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      stdout.write("\n");
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          finish();
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          finish();
          reject(new Error("Отменено."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Не задан MIGRATION_DATABASE_URL.");

  const rl = createInterface({ input: stdin, output: stdout });
  const login = (await rl.question("Логин администратора (email или телефон): ")).trim().toLowerCase();
  const fullName = (await rl.question("Имя: ")).trim();
  rl.close();
  if (login.length < 3 || login.length > 100) throw new Error("Логин: от 3 до 100 символов.");
  if (fullName.length < 1 || fullName.length > 100) throw new Error("Имя: от 1 до 100 символов.");

  const password = await askHidden("Пароль (не короче 12 символов): ");
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Пароль короче ${MIN_PASSWORD_LENGTH} символов.`);
  const repeat = await askHidden("Повторите пароль: ");
  if (repeat !== password) throw new Error("Пароли не совпадают.");

  const passwordHash = await hash(password, { algorithm: ARGON2ID });
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const { rowCount } = await db.query(
      `INSERT INTO platform_admins (login, password_hash, full_name, updated_at)
       VALUES ($1, $2, $3, now()) ON CONFLICT (login) DO NOTHING`,
      [login, passwordHash, fullName],
    );
    if (!rowCount) throw new Error("Администратор с таким логином уже существует, пароль не изменён.");
    console.log(`Администратор «${login}» создан. Вход: /admin/login`);
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
