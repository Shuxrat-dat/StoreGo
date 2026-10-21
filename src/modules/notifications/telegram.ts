// Клиент Telegram Bot API. Токен берётся только из окружения сервера (.env), в код и Git не попадает.
// Ошибки возвращаются как значение и очищаются от токена.

export type SendResult =
  | { ok: true }
  | { ok: false; kind: "retry" | "blocked" | "permanent"; retryAfterSec?: number; error: string };

export type TelegramUpdate = { updateId: number; chatId: string; chatType: string; text: string | null };

export interface TelegramClient {
  sendMessage(chatId: string, text: string): Promise<SendResult>;
  getUpdates(offset: number): Promise<TelegramUpdate[]>;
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
    async sendMessage(chatId, text) {
      try {
        const { res, data } = await call("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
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

    async getUpdates(offset) {
      const { res, data } = await call("getUpdates", { offset, timeout: 0, allowed_updates: ["message"] });
      if (!res.ok || !data?.ok || !Array.isArray(data.result)) {
        throw new Error(sanitizeError(`getUpdates failed: ${data?.description ?? res.status}`, token));
      }
      const updates: TelegramUpdate[] = [];
      for (const u of data.result as { update_id: number; message?: { chat?: { id: number; type: string }; text?: string } }[]) {
        updates.push({
          updateId: u.update_id,
          chatId: String(u.message?.chat?.id ?? ""),
          chatType: u.message?.chat?.type ?? "",
          text: typeof u.message?.text === "string" ? u.message.text : null,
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
