import { requireUser } from "@/lib/auth-request";
import { AppError, handle } from "@/lib/errors";
import { MAX_NAME_PHOTO_BYTES, readProductName } from "@/modules/catalog/name-reader";

export const maxDuration = 40;

// multipart/form-data, поле file (JPEG до 4 МБ). Ответ: { name: string | null }.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_NAME_PHOTO_BYTES + 64 * 1024) {
      throw new AppError("VALIDATION_ERROR", "Photo is too large (max 4 MB)");
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError("VALIDATION_ERROR", "Expected multipart/form-data");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION_ERROR", "Field file is required");
    return Response.json(await readProductName(user, new Uint8Array(await file.arrayBuffer())));
  });
}
