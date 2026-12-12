import { createHash, randomBytes } from "node:crypto";
import { scaleSyncTranslate } from "../../src/lib/i18n/scale-sync-messages";

// Новый токен выгрузки для весов (шаг 3, ручной): сам токен — на компьютер с программой, на сервер — только его SHA-256.
// Запуск: npm run scale-sync:token. Токен показывается один раз и нигде не сохраняется.
const locale = process.env.SCALE_SYNC_LOCALE === "uz-Latn" ? "uz-Latn" : "ru";
const token = randomBytes(32).toString("hex");
const hash = createHash("sha256").update(token).digest("hex");
console.log(scaleSyncTranslate(locale, "token.title"));
console.log(scaleSyncTranslate(locale, "token.client", { token }));
console.log(scaleSyncTranslate(locale, "token.server", { hash }));
console.log(scaleSyncTranslate(locale, "token.server2"));
