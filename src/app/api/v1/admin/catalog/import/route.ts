import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { AppError, handle } from "@/lib/errors";
import { importCatalog } from "@/modules/platform/catalog";

// Загрузка справочника из файла (B1): multipart, поле file, CSV или XLSX, колонки barcode и name (category и unit — по желанию).
// Ответ: { total, created, updated, errors: [{row, message}] }. Только администратор продукта.
export function POST(request: Request) {
  return handle(async () => {
    assertSameOrigin(request);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError("VALIDATION_ERROR", "Expected multipart/form-data");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION_ERROR", "Field file is required");
    return Response.json(await importCatalog(readAdminToken(request), { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }));
  });
}
