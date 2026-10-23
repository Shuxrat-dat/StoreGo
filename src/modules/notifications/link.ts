import type { Locale } from "@/lib/i18n/config";
import { notifyTranslate } from "@/lib/i18n/notify-messages";
import { hashToken } from "@/modules/auth/service";
import { handleCallback, handleCommand } from "./bot";
import { confirmTelegramLink, getPollOffset, savePollOffset } from "./queries";
import type { TelegramClient, TelegramUpdate } from "./telegram";

const START_RE = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{16,64}))?$/;

// Сообщение боту. Привязка только в личном чате и только по действующему одноразовому коду.
export async function handleUpdate(client: TelegramClient, update: TelegramUpdate): Promise<void> {
  if (update.callback) {
    await handleCallback(client, update);
    return;
  }
  if (!update.text || !update.chatId) return;
  const reply = (locale: Locale, key: Parameters<typeof notifyTranslate>[1], vars?: Record<string, string | number>) =>
    client.sendMessage(update.chatId, notifyTranslate(locale, key, vars)).catch(() => undefined);

  const m = START_RE.exec(update.text.trim());
  // Не «/start <код>»: это команда меню (/start, /help, /shop, /report, ...) или посторонний текст.
  if (!m || !m[1]) {
    await handleCommand(client, update);
    return;
  }
  if (update.chatType !== "private") return;

  let linked;
  try {
    linked = await confirmTelegramLink(hashToken(m[1]), BigInt(update.chatId));
  } catch (e) {
    if (e instanceof Error && e.message.includes("CHAT_TAKEN")) {
      await reply("ru", "bot.chatTaken");
      return;
    }
    throw e;
  }
  if (!linked) {
    await reply("ru", "bot.invalid");
    return;
  }
  await reply(linked.out_locale as Locale, "bot.linked", { name: linked.out_full_name });
}

// Опрашивает Telegram (getUpdates) и обрабатывает новые сообщения. Смещение сохраняется в БД.
export async function pollUpdates(client: TelegramClient): Promise<number> {
  const last = await getPollOffset();
  const updates = await client.getUpdates(last + 1);
  let maxId = last;
  for (const u of updates) {
    try {
      await handleUpdate(client, u);
    } catch (e) {
      console.error("[notifications] update handling failed:", e instanceof Error ? e.message.slice(0, 200) : "error");
    }
    if (u.updateId > maxId) maxId = u.updateId;
  }
  if (maxId > last) await savePollOffset(maxId);
  return updates.length;
}
