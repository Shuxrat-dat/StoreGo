import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Locale } from "../../src/lib/i18n/config";
import { scaleSyncTranslate, type ScaleSyncKey } from "../../src/lib/i18n/scale-sync-messages";
import { buildYesPosFile, type ScaleFileOptions } from "../../src/modules/equipment/scale-file";

// Программа scale-sync (D104, шаг 3): берёт весовые товары из StoreGo по токену только на чтение и пишет scale.txt для программы
// YesPOS AutoDownloadWithCsvFile. На весы, UDP и порт 5100 НЕ отправляет: это делает программа производителя.

export type SyncConfig = { url: string; token: string; out: string; locale: Locale; options: ScaleFileOptions };

export class SyncError extends Error {
  constructor(readonly key: ScaleSyncKey, readonly vars: Record<string, string | number> = {}) {
    super(key);
  }
}

// Настройки из окружения (.env). Токен нигде не выводится.
export function readConfig(env: Record<string, string | undefined>): SyncConfig {
  const bad: string[] = [];
  const token = env.SCALE_SYNC_TOKEN?.trim() ?? "";
  if (token.length < 32) bad.push("SCALE_SYNC_TOKEN");
  const out = env.SCALE_SYNC_OUT?.trim() ?? "";
  if (!out) bad.push("SCALE_SYNC_OUT");
  const url = (env.SCALE_SYNC_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) bad.push("SCALE_SYNC_URL");

  const multiplier = env.SCALE_SYNC_PRICE_MULTIPLIER?.trim();
  if (multiplier && !/^\d+(\.\d+)?$/.test(multiplier)) bad.push("SCALE_SYNC_PRICE_MULTIPLIER");
  const encoding = env.SCALE_SYNC_ENCODING?.trim();
  if (encoding && encoding !== "utf8-bom" && encoding !== "win1251") bad.push("SCALE_SYNC_ENCODING");
  const maxText = env.SCALE_SYNC_MAX_NAME_LENGTH?.trim();
  if (maxText && !/^[1-9]\d*$/.test(maxText)) bad.push("SCALE_SYNC_MAX_NAME_LENGTH");
  const locale = env.SCALE_SYNC_LOCALE?.trim() || "ru";
  if (locale !== "ru" && locale !== "uz-Latn") bad.push("SCALE_SYNC_LOCALE");
  if (bad.length) throw new SyncError("err.config", { names: bad.join(", ") });

  return {
    url,
    token,
    out,
    locale: locale as Locale,
    options: {
      priceMultiplier: multiplier || undefined,
      encoding: (encoding as ScaleFileOptions["encoding"]) || undefined,
      maxNameLength: maxText ? Number(maxText) : undefined,
    },
  };
}

const responseSchema = z.object({
  items: z.array(z.object({ plu: z.string(), name: z.string(), price: z.string() })),
  withoutPlu: z.array(z.string()),
});
export type SyncList = z.infer<typeof responseSchema>;

export type Deps = { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; log: (line: string) => void };

const ATTEMPTS = 3;
const DELAYS_SEC = [2, 5];

// Список из StoreGo. При сбое сети — повтор; 401/403/5xx не повторяются (повтор ничего не изменит).
export async function fetchList(config: SyncConfig, deps: Deps): Promise<SyncList> {
  const url = `${config.url}/api/v1/equipment/scale/sync`;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let res: Response;
    try {
      res = await deps.fetch(url, { headers: { authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(20_000) });
    } catch {
      if (attempt === ATTEMPTS) throw new SyncError("err.networkFinal", { url: config.url, max: ATTEMPTS });
      const sec = DELAYS_SEC[attempt - 1];
      deps.log(scaleSyncTranslate(config.locale, "err.network", { url: config.url, sec, n: attempt, max: ATTEMPTS }));
      await deps.sleep(sec * 1000);
      continue;
    }
    if (res.status === 401) throw new SyncError("err.auth");
    if (res.status === 403) throw new SyncError("err.notConfigured");
    if (!res.ok) throw new SyncError("err.server", { status: res.status });
    const parsed = responseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new SyncError("err.badResponse");
    return parsed.data;
  }
  throw new SyncError("err.networkFinal", { url: config.url, max: ATTEMPTS });
}

// Сначала временный файл, потом переименование: программа весов никогда не читает недописанный файл.
// shortcut: на Windows переименование не проходит, пока файл открыт программой весов; тогда 5 повторов по полсекунды.
export async function writeAtomic(file: string, bytes: Uint8Array, sleep: Deps["sleep"] = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const tmp = path.join(path.dirname(file), `${path.basename(file)}.tmp`);
  try {
    await fs.writeFile(tmp, bytes);
    for (let attempt = 1; ; attempt++) {
      try {
        await fs.rename(tmp, file);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
        await sleep(500);
      }
    }
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw new SyncError("err.write", { file, reason: (e as NodeJS.ErrnoException).code ?? "unknown" });
  }
}

// Один запуск: список → отчёт → файл. Пустой список файл не трогает (что делает пустой файл с весами, неизвестно: Q79).
export async function runSync(config: SyncConfig, deps: Deps): Promise<{ written: number }> {
  const t = (key: ScaleSyncKey, vars?: Record<string, string | number>) => scaleSyncTranslate(config.locale, key, vars);
  const list = await fetchList(config, deps);
  const file = buildYesPosFile(list.items, config.options);

  for (const s of file.skipped) deps.log(t(`skip.${s.reason}`, { name: s.name, plu: s.plu }));
  for (const w of file.warnings) deps.log(t(`warn.${w.reason}`, { name: w.name, plu: w.plu }));
  if (list.withoutPlu.length) deps.log(t("withoutPlu", { names: list.withoutPlu.join(", ") }));
  if (file.written === 0) {
    deps.log(t("empty"));
    return { written: 0 };
  }
  await writeAtomic(config.out, file.bytes, deps.sleep);
  deps.log(t("done", { written: file.written, file: config.out }));
  return { written: file.written };
}
