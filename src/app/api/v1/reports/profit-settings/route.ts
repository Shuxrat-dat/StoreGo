import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { getProfitSettings, updateProfitSettings } from "@/modules/reports/service";

// Настройка «администратор видит себестоимость и прибыль» (D19, D80). Читает и меняет только владелец.
export function GET(request: Request) {
  return handle(async () => Response.json(await getProfitSettings(await requireUser(request))));
}

export function PUT(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await updateProfitSettings(user, await readJson(request)));
  });
}
