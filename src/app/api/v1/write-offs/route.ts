import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { createWriteOff, listWriteOffs } from "@/modules/inventory/writeoff-service";

// Списания товара (H3): последние 50 и новое списание { clientUuid, productId, qty, reason, note? }.
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await listWriteOffs(user));
  });
}

// 201 — списано; 200 — повтор с тем же clientUuid, возвращается уже созданное списание.
export function POST(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const { writeOff, created } = await createWriteOff(user, await readJson(request));
    return Response.json(writeOff, { status: created ? 201 : 200 });
  });
}
