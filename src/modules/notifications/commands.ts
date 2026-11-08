import type { Locale } from "@/lib/i18n/config";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import type { TelegramClient } from "./telegram";

// Команды бота: узбекские названия (основные) и прежние английские, которые продолжают работать.
// Меню команд в Telegram: по умолчанию на узбекском, для клиентов с русским интерфейсом — на русском.

export type BotCommand = "start" | "help" | "shop" | "today" | "yesterday" | "week" | "shift" | "top" | "stock" | "low" | "settings" | "lang" | "disconnect";

const ALIASES: Record<string, BotCommand> = {
  start: "start",
  help: "help",
  yordam: "help",
  shop: "shop",
  dokon: "shop",
  report: "today",
  hisobot: "today",
  bugun: "today",
  kecha: "yesterday",
  hafta: "week",
  smena: "shift",
  top: "top",
  ombor: "stock",
  tugayapti: "low",
  settings: "settings",
  sozlamalar: "settings",
  til: "lang",
  disconnect: "disconnect",
  uzish: "disconnect",
};

// Название команды без «/» (регистр не важен) -> действие; неизвестная команда — undefined.
export function resolveCommand(name: string | undefined): BotCommand | undefined {
  return name ? ALIASES[name.toLowerCase()] : undefined;
}

// Меню: telegram-имя команды (латиница, нижний регистр) и ключ описания.
const MENU: { command: string; key: NotifyKey }[] = [
  { command: "bugun", key: "cmd.today" },
  { command: "kecha", key: "cmd.yesterday" },
  { command: "hafta", key: "cmd.week" },
  { command: "smena", key: "cmd.shift" },
  { command: "top", key: "cmd.top" },
  { command: "ombor", key: "cmd.stock" },
  { command: "tugayapti", key: "cmd.low" },
  { command: "dokon", key: "cmd.shop" },
  { command: "sozlamalar", key: "cmd.settings" },
  { command: "til", key: "cmd.lang" },
  { command: "uzish", key: "cmd.disconnect" },
  { command: "yordam", key: "cmd.help" },
];

export function commandMenu(locale: Locale): { command: string; description: string }[] {
  return MENU.map((m) => ({ command: m.command, description: notifyTranslate(locale, m.key) }));
}

// Регистрирует меню при запуске рабочего процесса. Сбой не критичен: бот работает и без меню. Возвращает, всё ли удалось.
export async function registerBotCommands(client: TelegramClient): Promise<boolean> {
  const uz = await client.setCommands(commandMenu("uz-Latn"));
  const ru = await client.setCommands(commandMenu("ru"), "ru");
  return uz && ru;
}
