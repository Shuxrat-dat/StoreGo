import type { DirectoryHit } from "./quick-add-flow";

// Общий справочник товаров со стороны браузера магазина (D72). Любая ошибка (нет права, нет связи, нет записи)
// не мешает работе: подсказка просто не появляется.
export async function fetchDirectory(code: string): Promise<DirectoryHit | null> {
  try {
    const res = await fetch(`/api/v1/catalog/lookup?barcode=${encodeURIComponent(code.trim())}`);
    if (!res.ok) return null;
    const hit = (await res.json()) as DirectoryHit;
    return hit.found && hit.item ? hit : null;
  } catch {
    return null;
  }
}

// Предложить товар магазина в общий справочник (B2, D73); ERROR — нет права, нет связи или товар не найден.
export async function suggestToDirectory(productId: string, barcode: string): Promise<"CREATED" | "EXISTS" | "LIMIT" | "ERROR"> {
  try {
    const res = await fetch("/api/v1/catalog/suggest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId, barcode }),
    });
    if (!res.ok) return "ERROR";
    const data = (await res.json()) as { result?: "CREATED" | "EXISTS" | "LIMIT" };
    return data.result ?? "ERROR";
  } catch {
    return "ERROR";
  }
}

// Копия фото справочника в карточку нового товара; false — не получилось (товар при этом уже создан).
export async function copyDirectoryPhoto(productId: string, catalogId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/v1/products/${productId}/image/from-catalog`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ catalogId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
