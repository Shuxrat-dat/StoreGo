import "dotenv/config";
import { scaleSyncTranslate } from "../../src/lib/i18n/scale-sync-messages";
import { readConfig, runSync, SyncError } from "./lib";

// Запуск: npm run scale-sync (вручную или по расписанию Windows). Настройки — в .env (SCALE_SYNC_*, см. .env.example).
async function main() {
  const locale = process.env.SCALE_SYNC_LOCALE === "uz-Latn" ? "uz-Latn" : "ru";
  try {
    const config = readConfig(process.env);
    await runSync(config, { fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), log: (line) => console.log(line) });
  } catch (e) {
    if (e instanceof SyncError) console.error(scaleSyncTranslate(locale, e.key, e.vars));
    else console.error(e);
    process.exit(1);
  }
}

void main();
