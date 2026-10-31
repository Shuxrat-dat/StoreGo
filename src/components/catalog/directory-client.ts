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
