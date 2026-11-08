// Клиент Telegram Bot API. Токен берётся только из окружения сервера (.env), в код и Git не попадает.
// Ошибки возвращаются как значение и очищаются от токена.

export type SendResult =
  | { ok: true }
  | { ok: false; kind: "retry" | "blocked" | "permanent"; retryAfterSec?: number; error: string };

// Нажатие кнопки под сообщением: id нужен, чтобы «погасить» кнопку; data приходит от клиента и ничему не доверяется.
export type TelegramCallback = { id: string; data: string; messageId?: number };
export type TelegramUpdate = { updateId: number; chatId: string; chatType: string; text: string | null; callback?: TelegramCallback };

// Кнопки под сообщением: строки кнопок, у каждой подпись и данные для обратного вызова (до 64 байт).
export type TelegramButton = { text: string; data: string };
export type SendOptions = { buttons?: TelegramButton[][] };

export interface TelegramClient {
  sendMessage(chatId: string, text: string, options?: SendOptions): Promise<SendResult>;
  // Заменяет текст и кнопки уже отправленного сообщения (экран настроек обновляется на месте, а не новым сообщением).
  editMessage(chatId: string, messageId: number, text: string, options?: SendOptions): Promise<SendResult>;
  answerCallback(callbackId: string): Promise<void>;
  getUpdates(offset: number): Promise<TelegramUpdate[]>;
  // Меню команд бота. languageCode не указан — меню по умолчанию, иначе для клиентов с этим языком интерфейса.
  setCommands(commands: { command: string; description: string }[], languageCode?: string): Promise<boolean>;
}

export type TelegramConfig = { token: string; username: string };

const MIN_TOKEN_LENGTH = 20;

export function getTelegramConfig(): TelegramConfig | null {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  const username = (process.env.TELEGRAM_BOT_USERNAME ?? "").replace(/^@/, "");
  if (token.length < MIN_TOKEN_LENGTH || !/^[A-Za-z0-9_]{3,64}$/.test(username)) return null;
  return { token, username };
}

// Сообщение об ошибке без токена (в тексте сетевых ошибок бывает адрес запроса) и не длиннее 200 символов.
export function sanitizeError(message: string, token?: string): string {
  let text = message;
  if (token) text = text.split(token).join("***");
  text = text.replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot***");
  return text.slice(0, 200);
}

export function createTelegramClient(token: string, fetchImpl: typeof fetch = fetch): TelegramClient {
  const base = `https://api.telegram.org/bot${token}`;

  async function call(method: string, body: unknown) {
    const res = await fetchImpl(`${base}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      error_code?: number;
      parameters?: { retry_after?: number };
      result?: unknown;
    } | null;
    return { res, data };
  }

  return {
    async sendMessage(chatId, text, options) {
      try {
        const replyMarkup = options?.buttons?.length
          ? { reply_markup: { inline_keyboard: options.buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } }
          : {};
        const { res, data } = await call("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true, ...replyMarkup });
        if (res.ok && data?.ok) return { ok: true };
        const code = data?.error_code ?? res.status;
        const error = sanitizeError(`Telegram ${code}: ${data?.description ?? `HTTP ${res.status}`}`, token);
        if (code === 429) return { ok: false, kind: "retry", retryAfterSec: Number(data?.parameters?.retry_after) || 30, error };
        if (code === 403 || (code === 400 && /chat not found/i.test(data?.description ?? ""))) return { ok: false, kind: "blocked", error };
        if (code >= 500) return { ok: false, kind: "retry", error };
        return { ok: false, kind: "permanent", error };
      } catch (e) {
        return { ok: false, kind: "retry", error: sanitizeError(e instanceof Error ? e.message : "network error", token) };
      }
    },

    async editMessage(chatId, messageId, text, options) {
      try {
        const replyMarkup = options?.buttons?.length
          ? { reply_markup: { inline_keyboard: options.buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } }
          : {};
        const { res, data } = await call("editMessageText", { chat_id: chatId, message_id: messageId, text, disable_web_page_preview: true, ...replyMarkup });
        if (res.ok && data?.ok) return { ok: true };
        const code = data?.error_code ?? res.status;
        // Тот же текст и кнопки: Telegram отвечает 400 «not modified» — это не ошибка.
        if (code === 400 && /not modified/i.test(data?.description ?? "")) return { ok: true };
        const error = sanitizeError(`Telegram ${code}: ${data?.description ?? `HTTP ${res.status}`}`, token);
        if (code === 429) return { ok: false, kind: "retry", retryAfterSec: Number(data?.parameters?.retry_after) || 30, error };
        if (code === 403) return { ok: false, kind: "blocked", error };
        if (code >= 500) return { ok: false, kind: "retry", error };
        return { ok: false, kind: "permanent", error };
      } catch (e) {
        return { ok: false, kind: "retry", error: sanitizeError(e instanceof Error ? e.message : "network error", token) };
      }
    },

    async answerCallback(callbackId) {
      // Только гасит «часики» на кнопке: сбой здесь ни на что не влияет.
      await call("answerCallbackQuery", { callback_query_id: callbackId }).catch(() => undefined);
    },

    async setCommands(commands, languageCode) {
      try {
        const { res, data } = await call("setMyCommands", { commands, ...(languageCode ? { language_code: languageCode } : {}) });
        return res.ok && data?.ok === true;
      } catch {
        return false;
      }
    },

    async getUpdates(offset) {
      const { res, data } = await call("getUpdates", { offset, timeout: 0, allowed_updates: ["message", "callback_query"] });
      if (!res.ok || !data?.ok || !Array.isArray(data.result)) {
        throw new Error(sanitizeError(`getUpdates failed: ${data?.description ?? res.status}`, token));
      }
      const updates: TelegramUpdate[] = [];
      type Raw = {
        update_id: number;
        message?: { chat?: { id: number; type: string }; text?: string };
        callback_query?: { id?: string; data?: string; message?: { message_id?: number; chat?: { id: number; type: string } } };
      };
      for (const u of data.result as Raw[]) {
        // Чат берётся из сообщения, под которым нажата кнопка, а не из данных кнопки.
        const cb = u.callback_query;
        const chat = u.message?.chat ?? cb?.message?.chat;
        const messageId = typeof cb?.message?.message_id === "number" ? { messageId: cb.message.message_id } : {};
        const callback = cb && typeof cb.id === "string" && typeof cb.data === "string" ? { callback: { id: cb.id, data: cb.data, ...messageId } } : {};
        updates.push({
          updateId: u.update_id,
          chatId: String(chat?.id ?? ""),
          chatType: chat?.type ?? "",
          text: typeof u.message?.text === "string" ? u.message.text : null,
          ...callback,
        });
      }
      return updates;
    },
  };
}

export function getTelegramClient(): TelegramClient | null {
  const config = getTelegramConfig();
  return config ? createTelegramClient(config.token) : null;
}
