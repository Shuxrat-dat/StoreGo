import type { Locale } from "./config";

// Тексты программы scripts/scale-sync (консоль): отчёт и ошибки простыми словами. Без серверных импортов.
const ru = {
  done: "Готово: записано товаров {written}. Файл: {file}",
  "skip.NO_PLU": "Пропущен «{name}»: у товара нет PLU.",
  "skip.DUPLICATE_PLU": "Пропущен «{name}»: PLU {plu} уже занят другим товаром.",
  "warn.ZERO_PRICE": "Внимание: у «{name}» (PLU {plu}) цена 0.",
  "warn.NAME_TRUNCATED": "Внимание: название «{name}» (PLU {plu}) обрезано до заданной длины.",
  withoutPlu: "Весовые товары без PLU (в файл не попали): {names}",
  empty: "Нет весовых товаров с PLU. Файл не изменён: старый файл остаётся как был.",
  "err.config": "Не заданы или неверны настройки: {names}. Заполните их в файле .env.",
  "err.network": "Не удалось связаться со StoreGo ({url}). Повтор через {sec} с (попытка {n} из {max}).",
  "err.networkFinal": "Не удалось связаться со StoreGo ({url}) после {max} попыток. Проверьте, что StoreGo запущен.",
  "err.auth": "Сервер не принял токен (SCALE_SYNC_TOKEN). Проверьте токен или создайте новый.",
  "err.notConfigured": "На сервере не настроена выгрузка для весов (переменные SCALE_SYNC_* в .env сервера).",
  "err.server": "Сервер ответил ошибкой {status}. Файл не изменён.",
  "err.badResponse": "Сервер прислал непонятный ответ. Файл не изменён.",
  "err.write": "Не удалось записать файл {file}: {reason}. Проверьте, что папка существует и файл не занят.",
  "token.title": "Токен для весов создан. Сохраните его: он больше нигде не показывается.",
  "token.client": "На компьютере с программой, в .env:   SCALE_SYNC_TOKEN={token}",
  "token.server": "На сервере StoreGo, в .env:   SCALE_SYNC_TOKEN_SHA256={hash}",
  "token.server2": "Там же задайте SCALE_SYNC_TENANT_ID и SCALE_SYNC_USER_ID (id магазина и владельца), затем перезапустите StoreGo.",
} as const;

export type ScaleSyncKey = keyof typeof ru;

const uzLatn: Record<ScaleSyncKey, string> = {
  done: "Tayyor: {written} ta tovar yozildi. Fayl: {file}",
  "skip.NO_PLU": "«{name}» o‘tkazib yuborildi: tovarda PLU yo‘q.",
  "skip.DUPLICATE_PLU": "«{name}» o‘tkazib yuborildi: PLU {plu} boshqa tovarda band.",
  "warn.ZERO_PRICE": "Diqqat: «{name}» (PLU {plu}) narxi 0.",
  "warn.NAME_TRUNCATED": "Diqqat: «{name}» (PLU {plu}) nomi belgilangan uzunlikkacha qisqartirildi.",
  withoutPlu: "PLU siz tarozi tovarlari (faylga kirmadi): {names}",
  empty: "PLU li tarozi tovarlari yo‘q. Fayl o‘zgarmadi: eski fayl avvalgidek qoladi.",
  "err.config": "Sozlamalar kiritilmagan yoki noto‘g‘ri: {names}. Ularni .env faylida to‘ldiring.",
  "err.network": "StoreGo ({url}) bilan bog‘lanib bo‘lmadi. {sec} soniyadan keyin qayta uriniladi ({n}/{max}-urinish).",
  "err.networkFinal": "StoreGo ({url}) bilan {max} urinishdan keyin ham bog‘lanib bo‘lmadi. StoreGo ishlayotganini tekshiring.",
  "err.auth": "Server tokenni qabul qilmadi (SCALE_SYNC_TOKEN). Tokenni tekshiring yoki yangisini yarating.",
  "err.notConfigured": "Serverda tarozi uchun yuklash sozlanmagan (serverdagi .env da SCALE_SYNC_* o‘zgaruvchilari).",
  "err.server": "Server {status} xatosini qaytardi. Fayl o‘zgarmadi.",
  "err.badResponse": "Server tushunarsiz javob yubordi. Fayl o‘zgarmadi.",
  "err.write": "{file} faylini yozib bo‘lmadi: {reason}. Papka mavjudligini va fayl band emasligini tekshiring.",
  "token.title": "Tarozi uchun token yaratildi. Uni saqlang: u boshqa hech qayerda ko‘rsatilmaydi.",
  "token.client": "Dastur turgan kompyuterda, .env da:   SCALE_SYNC_TOKEN={token}",
  "token.server": "StoreGo serverida, .env da:   SCALE_SYNC_TOKEN_SHA256={hash}",
  "token.server2": "U yerda SCALE_SYNC_TENANT_ID va SCALE_SYNC_USER_ID ni ham kiriting (do‘kon va ega id si), so‘ng StoreGo ni qayta ishga tushiring.",
};

export const scaleSyncMessages: Record<Locale, Record<ScaleSyncKey, string>> = { ru, "uz-Latn": uzLatn };

export function scaleSyncTranslate(locale: Locale, key: ScaleSyncKey, vars?: Record<string, string | number>): string {
  const template = scaleSyncMessages[locale][key];
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? String(vars[name]) : `{${name}}`));
}
