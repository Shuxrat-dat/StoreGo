import { requireUser } from "@/lib/auth-request";
import { AppError, handle } from "@/lib/errors";
import { listDocuments, uploadDocument } from "@/modules/stock-ai/service";

export const maxDuration = 120;

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listDocuments(user));
  });
}

// Загрузка накладной (AI1): multipart, поле file. Разбор идёт в этом же запросе; ответ — документ со строками или с кодом ошибки.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError("VALIDATION_ERROR", "Expected multipart/form-data");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION_ERROR", "Field file is required");
    return Response.json(await uploadDocument(user, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }), { status: 201 });
  });
}
