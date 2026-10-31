import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { AppError, handle } from "@/lib/errors";
import { MAX_IMAGE_BYTES } from "@/modules/catalog/image-service";
import { clearCatalogImage, getCatalogImage, setCatalogImage } from "@/modules/platform/catalog";

// Фото записи справочника: GET — просмотр, PUT (multipart, поле file) — загрузка, DELETE — убрать. Только администратор продукта.
export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const image = await getCatalogImage(readAdminToken(request), (await params).id);
    return new Response(new Uint8Array(image.data), {
      headers: { "content-type": image.contentType, "cache-control": "private, no-cache", etag: `"${image.sha256}"`, "x-content-type-options": "nosniff" },
    });
  });
}

export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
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
    if (file.size > MAX_IMAGE_BYTES) throw new AppError("VALIDATION_ERROR", "Image is too large (max 5 MB)", { reason: "too_large" });
    return Response.json(await setCatalogImage(readAdminToken(request), (await params).id, { bytes: new Uint8Array(await file.arrayBuffer()) }));
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    return Response.json(await clearCatalogImage(readAdminToken(request), (await params).id));
  });
}
