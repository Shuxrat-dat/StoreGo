import type { Locale } from "@/lib/i18n/config";
import type { PrintWidth } from "./print-width";

// Прямая печать чека на принтер через сервер (ESC/POS). Если не вышло, окно чека печатает через браузер, как раньше.

export type PrintResult =
  | { ok: true; drawerOpened: boolean }
  | { ok: false; reason: "PRINTER_OFF" | "PRINTER_FAILED" | "SESSION" | "OTHER"; detail?: string };

// Разбор ответа POST /api/v1/sales/:id/print (чистая функция: проверяется тестами).
export function classifyPrint(status: number, data: unknown): PrintResult {
  const d = data as { ok?: boolean; drawerOpened?: boolean; error?: { code?: string; details?: { reason?: string; detail?: unknown } } } | null;
  if (status >= 200 && status < 300 && d?.ok === true) return { ok: true, drawerOpened: d.drawerOpened === true };
  if (status === 401 || d?.error?.code === "UNAUTHENTICATED") return { ok: false, reason: "SESSION" };
  const reason = d?.error?.details?.reason;
  if (reason === "PRINTER_OFF" || reason === "PRINTER_FAILED") {
    return { ok: false, reason, ...(typeof d?.error?.details?.detail === "string" ? { detail: d.error.details.detail } : {}) };
  }
  return { ok: false, reason: "OTHER" };
}

export async function printReceiptRequest(saleId: string, opts: { width: PrintWidth; locale: Locale; copy: boolean; change?: string }): Promise<PrintResult> {
  try {
    const res = await fetch(`/api/v1/sales/${saleId}/print`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ width: opts.width, locale: opts.locale, copy: opts.copy, ...(opts.change ? { change: opts.change } : {}) }),
    });
    return classifyPrint(res.status, await res.json().catch(() => null));
  } catch {
    return { ok: false, reason: "OTHER" };
  }
}
