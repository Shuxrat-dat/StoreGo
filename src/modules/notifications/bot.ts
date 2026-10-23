import type { Locale } from "@/lib/i18n/config";
import { notifyTranslate, type NotifyKey } from "@/lib/i18n/notify-messages";
import type { Role } from "@/lib/permissions";
import { withTenant } from "@/lib/tenant-context";
import { chatLinks, chatSettings, saveChatSettings, unlinkChat, type ChatLink, type ChatSettings } from "./queries";
import { buildSnapshot, renderReportForRole, tashkentDate } from "./report";
import {
  allowedTypesForRole,
  formatMinutes,
  normalizeTypes,
  REPORT_TYPES,
  SCHEDULE_MODES,
  settingsFromRow,
  shiftMinutes,
  toggleType,
  type ReportSettings,
  type ReportType,
  type ScheduleMode,
} from "./settings";
import { sanitizeError, type TelegramButton, type TelegramClient, type TelegramUpdate } from "./telegram";

// Команды и кнопки бота. Магазин и права определяются только по chat_id чата, из которого пришло сообщение:
// ни название, ни id магазина из текста пользователя не принимаются. Данные магазина читаются под его tenant (RLS).

export const REPORT_COOLDOWN_SEC = 15;
const MAX_BUTTON_TEXT = 40;
const COMMAND_RE = /^\/(\w+)(?:@\w+)?(?:\s|$)/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_ID_RE = /^-?\d{1,20}$/;

// Когда чат последний раз просил отчёт (защита от частых запросов). Живёт в памяти рабочего процесса.
const lastReportAt = new Map<string, number>();
export function resetBotState() {
  lastReportAt.clear();
}

type Vars = Record<string, string | number>;
type Tr = (key: NotifyKey, vars?: Vars) => string;

const translator = (locale: Locale): Tr => (key, vars) => notifyTranslate(locale, key, vars);
const localeOf = (links: ChatLink[]): Locale => (links[0]?.locale === "uz-Latn" ? "uz-Latn" : "ru");
const clip = (text: string) => (text.length > MAX_BUTTON_TEXT ? `${text.slice(0, MAX_BUTTON_TEXT - 1)}…` : text);

function menu(t: Tr): TelegramButton[][] {
  return [
    [
      { text: t("bot.btn.report"), data: "cmd:report" },
      { text: t("bot.btn.shop"), data: "cmd:shop" },
    ],
    [
      { text: t("bot.btn.settings"), data: "cmd:settings" },
      { text: t("bot.btn.connect"), data: "cmd:connect" },
    ],
    [{ text: t("bot.btn.help"), data: "cmd:help" }],
  ];
}

async function send(client: TelegramClient, chatId: string, text: string, buttons?: TelegramButton[][]) {
  await client.sendMessage(chatId, text, buttons ? { buttons } : undefined).catch(() => undefined);
}

async function showShops(client: TelegramClient, chatId: string, links: ChatLink[], t: Tr) {
  if (links.length === 0) {
    await send(client, chatId, `${t("bot.shop.none")}\n${t("bot.connect")}`, menu(t));
    return;
  }
  const lines = [t("bot.shop.title")];
  for (const l of links) {
    const role = notifyTranslate(localeOf(links), `settings.role.${l.role === "CASHIER" ? "ADMIN" : l.role}` as NotifyKey);
    lines.push(t("bot.shop.line", { store: l.storeName ?? "—", name: l.fullName, role }) + (l.eligible ? "" : t("bot.shop.paused")));
  }
  if (links.some((l) => !l.eligible)) lines.push(t("bot.shop.pausedNote"));
  const buttons = links.map((l) => [{ text: clip(t("bot.btn.disconnectShop", { store: l.storeName ?? "—" })), data: `unlink:ask:${l.userId}` }]);
  await send(client, chatId, lines.join("\n"), buttons);
}

// Отчёт за сегодня (Ташкент) по каждому магазину, где у этого чата есть право получать отчёты.
async function showReports(client: TelegramClient, chatId: string, links: ChatLink[], t: Tr, now: number) {
  const last = lastReportAt.get(chatId);
  if (last !== undefined && now - last < REPORT_COOLDOWN_SEC * 1000) {
    await send(client, chatId, t("bot.report.wait", { sec: REPORT_COOLDOWN_SEC }));
    return;
  }
  const allowed = links.filter((l) => l.eligible && l.storeId !== null);
  if (allowed.length === 0) {
    await send(client, chatId, t("bot.report.none"), menu(t));
    return;
  }
  lastReportAt.set(chatId, now);
  if (lastReportAt.size > 1000) {
    for (const [key, at] of lastReportAt) if (now - at >= REPORT_COOLDOWN_SEC * 1000) lastReportAt.delete(key);
  }
  const reportDate = tashkentDate(new Date(now));
  for (const l of allowed) {
    const lt = translator(l.locale === "uz-Latn" ? "uz-Latn" : "ru");
    const store = l.storeName ?? "—";
    try {
      const snapshot = await withTenant(l.tenantId, (tx) => buildSnapshot(tx, { storeId: l.storeId!, storeName: store, reportDate, now: new Date(now) }));
      const mine = await chatSettings(BigInt(chatId), l.userId);
      const types = mine ? normalizeTypes(mine.types, l.role) : undefined;
      const text = renderReportForRole({ snapshot, role: l.role as Role, locale: l.locale as Locale, types });
      await send(client, chatId, text ?? lt("bot.report.empty", { store }));
    } catch (e) {
      console.error("[notifications] bot report failed:", sanitizeError(e instanceof Error ? e.message : "error"));
      await send(client, chatId, lt("bot.report.failed"));
    }
  }
}

// Показывает экран на месте нажатой кнопки (editMessage); если не вышло или это команда — новым сообщением.
async function present(client: TelegramClient, chatId: string, messageId: number | undefined, text: string, buttons?: TelegramButton[][]) {
  if (messageId !== undefined) {
    const edited = await client.editMessage(chatId, messageId, text, buttons ? { buttons } : undefined).catch(() => null);
    if (edited?.ok) return;
  }
  await send(client, chatId, text, buttons);
}

const toSettings = (row: ChatSettings, role: string): ReportSettings =>
  settingsFromRow({ reportTypes: row.types, scheduleMode: row.mode, sendMinutes: row.minutes, weeklyDay: row.weeklyDay }, role);

// Экран настроек отчётов одной привязки: текст с текущими значениями и кнопки. Данные кнопок содержат id сотрудника
// (до 64 байт), но он проверяется по привязкам этого чата при каждом нажатии.
function settingsScreen(link: ChatLink, s: ReportSettings, t: Tr): { text: string; buttons: TelegramButton[][] } {
  const uid = link.userId;
  const lines = [
    t("set.title", { store: link.storeName ?? "—" }),
    t("set.types", { list: s.types.map((x) => t(`set.type.${x}` as NotifyKey)).join(", ") }),
    t("set.mode", { mode: t(`set.mode.${s.mode}` as NotifyKey) }),
  ];
  if (s.mode !== "SHIFT_CLOSE") lines.push(t("set.time", { time: formatMinutes(s.minutes) }));
  if (s.mode === "WEEKLY") lines.push(t("set.day", { day: t(`set.dayLong.${s.weeklyDay}` as NotifyKey) }));
  lines.push(t("set.note"));

  const typeButtons = allowedTypesForRole(link.role).map((x) => ({
    text: clip(`${s.types.includes(x) ? "✅" : "⬜"} ${t(`set.type.${x}` as NotifyKey)}`),
    data: `set:t:${x}:${uid}`,
  }));
  const buttons: TelegramButton[][] = [];
  for (let i = 0; i < typeButtons.length; i += 2) buttons.push(typeButtons.slice(i, i + 2));
  buttons.push(SCHEDULE_MODES.map((m) => ({ text: clip(`${s.mode === m ? "● " : ""}${t(`set.mode.${m}` as NotifyKey)}`), data: `set:m:${m}:${uid}` })));
  if (s.mode !== "SHIFT_CLOSE") {
    buttons.push([
      { text: t("set.btn.minusHour"), data: `set:d:-60:${uid}` },
      { text: t("set.btn.minusHalf"), data: `set:d:-30:${uid}` },
      { text: t("set.btn.plusHalf"), data: `set:d:30:${uid}` },
      { text: t("set.btn.plusHour"), data: `set:d:60:${uid}` },
    ]);
  }
  if (s.mode === "WEEKLY") {
    buttons.push([1, 2, 3, 4, 5, 6, 7].map((n) => ({ text: `${s.weeklyDay === n ? "•" : ""}${t(`set.dayShort.${n}` as NotifyKey)}`, data: `set:w:${n}:${uid}` })));
  }
  return { text: lines.join("\n"), buttons };
}

async function showSettings(client: TelegramClient, chatId: string, messageId: number | undefined, links: ChatLink[], t: Tr, userId?: string) {
  const allowed = links.filter((l) => l.eligible);
  if (allowed.length === 0) return present(client, chatId, messageId, t("bot.report.none"), menu(t));
  const link = userId ? allowed.find((l) => l.userId === userId) : allowed.length === 1 ? allowed[0] : undefined;
  if (!link) {
    if (userId) return present(client, chatId, messageId, t("set.unavailable"));
    const buttons = allowed.map((l) => [{ text: clip(l.storeName ?? "—"), data: `set:s:${l.userId}` }]);
    return present(client, chatId, messageId, t("set.pick"), buttons);
  }
  const row = await chatSettings(BigInt(chatId), link.userId);
  if (!row) return present(client, chatId, messageId, t("set.unavailable"));
  const lt = translator(link.locale === "uz-Latn" ? "uz-Latn" : "ru");
  const screen = settingsScreen(link, toSettings(row, link.role), lt);
  return present(client, chatId, messageId, screen.text, screen.buttons);
}

// Нажатие в настройках: действие и значение проверяются, привязка — только своего чата и только действующая.
async function changeSettings(client: TelegramClient, chatId: string, messageId: number | undefined, links: ChatLink[], t: Tr, parts: string[]) {
  const [, action, arg, id] = parts;
  if (action === "s") return showSettings(client, chatId, messageId, links, t, arg);
  const link = id ? links.find((l) => l.userId === id && l.eligible) : undefined;
  if (!link || !id) return present(client, chatId, messageId, t("set.unavailable"));
  const row = await chatSettings(BigInt(chatId), id);
  if (!row) return present(client, chatId, messageId, t("set.unavailable"));
  const current = toSettings(row, link.role);

  let patch: { types?: ReportType[]; mode?: ScheduleMode; minutes?: number; weeklyDay?: number } | null = null;
  if (action === "t" && (REPORT_TYPES as readonly string[]).includes(arg)) patch = { types: toggleType(current.types, arg as ReportType, link.role) };
  else if (action === "m" && (SCHEDULE_MODES as readonly string[]).includes(arg)) patch = { mode: arg as ScheduleMode };
  else if (action === "d" && ["-60", "-30", "30", "60"].includes(arg)) patch = { minutes: shiftMinutes(current.minutes, Number(arg)) };
  else if (action === "w" && /^[1-7]$/.test(arg)) patch = { weeklyDay: Number(arg) };
  if (!patch) return;
  if ((await saveChatSettings(BigInt(chatId), id, patch)) === 0) return present(client, chatId, messageId, t("set.unavailable"));
  return showSettings(client, chatId, messageId, links, t, id);
}

async function askUnlink(client: TelegramClient, chatId: string, link: ChatLink, t: Tr) {
  await send(client, chatId, t("bot.unlink.ask", { store: link.storeName ?? "—" }), [
    [
      { text: t("bot.btn.yes"), data: `unlink:yes:${link.userId}` },
      { text: t("bot.btn.no"), data: "unlink:no" },
    ],
  ]);
}

async function pickUnlink(client: TelegramClient, chatId: string, links: ChatLink[], t: Tr) {
  if (links.length === 0) return send(client, chatId, `${t("bot.shop.none")}\n${t("bot.connect")}`, menu(t));
  if (links.length === 1) return askUnlink(client, chatId, links[0], t);
  const buttons = links.map((l) => [{ text: clip(t("bot.btn.disconnectShop", { store: l.storeName ?? "—" })), data: `unlink:ask:${l.userId}` }]);
  await send(client, chatId, t("bot.unlink.pick"), buttons);
}

// Текстовая команда. Работает только в личном чате.
export async function handleCommand(client: TelegramClient, update: TelegramUpdate, now = Date.now()): Promise<void> {
  if (!update.text || update.chatType !== "private" || !CHAT_ID_RE.test(update.chatId)) return;
  const chatId = update.chatId;
  const links = await chatLinks(BigInt(chatId));
  const t = translator(localeOf(links));

  switch (COMMAND_RE.exec(update.text.trim())?.[1]?.toLowerCase()) {
    case "start":
      return send(client, chatId, `${t("bot.start")}\n${t("bot.connect")}`, menu(t));
    case "help":
      return send(client, chatId, t("bot.help"), menu(t));
    case "shop":
      return showShops(client, chatId, links, t);
    case "report":
      return showReports(client, chatId, links, t, now);
    case "settings":
      return showSettings(client, chatId, undefined, links, t);
    case "disconnect":
      return pickUnlink(client, chatId, links, t);
    default:
      return send(client, chatId, t("bot.unknown"));
  }
}

// Нажатие кнопки. Чат берётся из сообщения с кнопкой, а данные кнопки считаем недоверенными:
// отвязать можно только привязку, которая действительно принадлежит этому чату.
export async function handleCallback(client: TelegramClient, update: TelegramUpdate, now = Date.now()): Promise<void> {
  const cb = update.callback;
  if (!cb) return;
  await client.answerCallback(cb.id).catch(() => undefined);
  if (update.chatType !== "private" || !CHAT_ID_RE.test(update.chatId)) return;
  const chatId = update.chatId;
  const links = await chatLinks(BigInt(chatId));
  const t = translator(localeOf(links));
  const [kind, action, id] = cb.data.split(":");

  if (kind === "cmd") {
    if (action === "shop") return showShops(client, chatId, links, t);
    if (action === "report") return showReports(client, chatId, links, t, now);
    if (action === "help") return send(client, chatId, t("bot.help"), menu(t));
    if (action === "connect") return send(client, chatId, t("bot.connect"), menu(t));
    if (action === "settings") return showSettings(client, chatId, cb.messageId, links, t);
    return;
  }
  if (kind === "set") return changeSettings(client, chatId, cb.messageId, links, t, cb.data.split(":"));
  if (kind !== "unlink") return;
  if (action === "no") return;
  if ((action !== "ask" && action !== "yes") || !id || !UUID_RE.test(id)) return;

  const link = links.find((l) => l.userId === id);
  if (!link) return send(client, chatId, t("bot.unlinkNone"));
  if (action === "ask") return askUnlink(client, chatId, link, t);
  const removed = await unlinkChat(BigInt(chatId), link.userId);
  await send(client, chatId, removed > 0 ? t("bot.unlinked", { store: link.storeName ?? "—" }) : t("bot.unlinkNone"));
}
