import "dotenv/config";
import { registerBotCommands } from "../src/modules/notifications/commands";
import { createTelegramClient, getTelegramConfig, sanitizeError } from "../src/modules/notifications/telegram";
import { runCycle } from "../src/modules/notifications/worker";

// Рабочий процесс уведомлений: опрос Telegram (привязка чатов), отправка очереди, повторы после ошибок.
// Запуск: npm run notify:worker (на сервере или компьютере магазина, постоянно). Остановка: Ctrl+C.
const INTERVAL_MS = 5000;

async function main() {
  const config = getTelegramConfig();
  if (!config) {
    console.error("Не заданы TELEGRAM_BOT_TOKEN (не короче 20 символов) и TELEGRAM_BOT_USERNAME в .env. Рабочий процесс не запущен.");
    process.exit(1);
  }
  const client = createTelegramClient(config.token);
  let stop = false;
  process.on("SIGINT", () => {
    stop = true;
  });
  console.log(`Рабочий процесс уведомлений запущен (бот @${config.username}). Остановка: Ctrl+C.`);
  // Меню команд (uz по умолчанию, ru для русского интерфейса Telegram). Сбой не мешает работе: бот отвечает и без меню.
  if (!(await registerBotCommands(client))) console.error("Не удалось обновить меню команд бота (setMyCommands). Бот продолжает работать.");

  while (!stop) {
    try {
      const r = await runCycle(client);
      if (r.claimed || r.swept || r.updates || r.scheduled) {
        console.log(`[${new Date().toISOString()}] отправлено ${r.sent}, повтор ${r.retried}, ошибок ${r.failed}, отменено ${r.cancelled}, догнано отчётов ${r.swept}, по расписанию поставлено ${r.scheduled}, сообщений боту ${r.updates}`);
      }
    } catch (e) {
      console.error("Цикл завершился ошибкой:", sanitizeError(e instanceof Error ? e.message : String(e), config.token));
    }
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
  }
  console.log("Остановлено.");
  process.exit(0);
}

void main();
