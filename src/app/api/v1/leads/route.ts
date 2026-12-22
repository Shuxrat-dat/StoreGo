import { handle, readJson } from "@/lib/errors";
import { createLead } from "@/modules/leads/service";

// Публичный приём заявок: вызывает только сервер лендинга с общим ключом (docs/API.md).
// Ответ одинаков для новой заявки и повтора открытой: наличие чужой заявки не раскрывается.
export function POST(request: Request) {
  return handle(async () => {
    const ctx = {
      apiKey: request.headers.get("x-lead-api-key"),
      clientIp: request.headers.get("x-client-ip"),
    };
    await createLead(ctx, await readJson(request));
    return Response.json({ ok: true }, { status: 201 });
  });
}
