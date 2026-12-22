import { requireUser } from "@/lib/auth-request";
import { AppError, handle } from "@/lib/errors";
import { deleteProductImage, MAX_IMAGE_BYTES, setProductImage } from "@/modules/catalog/image-service";

// multipart/form-data, поле file (JPG, PNG или WebP до 5 МБ). Ответ: { productId, imageUrl, width, height, byteSize }.
export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    // Заведомо большой запрос отклоняем до разбора: formData() читает тело целиком в память. Запас — на поля multipart.
    if (Number(request.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES + 64 * 1024) {
      throw new AppError("VALIDATION_ERROR", "Image is too large (max 5 MB)", { reason: "too_large" });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError("VALIDATION_ERROR", "Expected multipart/form-data");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION_ERROR", "Field file is required");
    // Размер проверяется до чтения содержимого; точная проверка — в сервисе.
    if (file.size > MAX_IMAGE_BYTES) {
      throw new AppError("VALIDATION_ERROR", "Image is too large (max 5 MB)", { reason: "too_large" });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    return Response.json(await setProductImage(user, (await params).id, { bytes }));
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await deleteProductImage(user, (await params).id));
  });
}
