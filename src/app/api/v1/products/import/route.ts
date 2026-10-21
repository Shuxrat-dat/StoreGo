import { requireUser } from "@/lib/auth-request";
import { AppError, handle } from "@/lib/errors";
import { importProducts } from "@/modules/catalog/service";

// multipart/form-data, поле file (.csv или .xlsx). Ответ: { created, updated, errors:[{row, code, message}] }.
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
    const bytes = new Uint8Array(await file.arrayBuffer());
    return Response.json(await importProducts(user, { name: file.name, bytes }));
  });
}
