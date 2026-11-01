import type { AdminErrorKey } from "./admin-api";

export type CatalogErrorKey = AdminErrorKey | "barcodeTaken" | "badInput" | "tooBig";

// Шаблон файла для загрузки: те же колонки, что понимает сервер (barcode, name обязательны). BOM, чтобы Excel открыл кириллицу.
export const TEMPLATE_CSV = "﻿barcode,name,category,unit\r\n4780000000014,Молоко 1 л,Молочные,pcs\r\n";

export type CatalogResult<T> = { ok: true; data: T } | { ok: false; errorKey: CatalogErrorKey };

// Запрос к /api/v1/admin/catalog/*: JSON или FormData (фото, файл). Ошибки возвращаются как значение (ключ для подписи).
export async function catalogRequest<T = unknown>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<CatalogResult<T>> {
  try {
    const isForm = body instanceof FormData;
    const res = await fetch(`/api/v1/admin/catalog${path}`, {
      method,
      headers: body === undefined || isForm ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
    if (res.ok) return { ok: true, data: (await res.json().catch(() => null)) as T };
    const data = await res.json().catch(() => null);
    const code: string | undefined = data?.error?.code;
    const reason: string | undefined = data?.error?.details?.reason;
    if (code === "UNAUTHENTICATED") return { ok: false, errorKey: "unauth" };
    if (code === "RATE_LIMITED") return { ok: false, errorKey: "locked" };
    if (code === "FORBIDDEN") return { ok: false, errorKey: "origin" };
    if (code === "CONFLICT") return { ok: false, errorKey: reason === "BARCODE_TAKEN" ? "barcodeTaken" : "conflict" };
    if (code === "NOT_FOUND") return { ok: false, errorKey: "notFound" };
    if (code === "VALIDATION_ERROR") return { ok: false, errorKey: reason === "too_large" ? "tooBig" : "badInput" };
    return { ok: false, errorKey: "generic" };
  } catch {
    return { ok: false, errorKey: "network" };
  }
}
