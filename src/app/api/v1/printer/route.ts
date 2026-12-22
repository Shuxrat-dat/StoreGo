import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { getPrinterStatus } from "@/modules/printing/service";
import { resetPrinterSettings, savePrinterSettings } from "@/modules/printing/settings";

// Состояние принтера чеков: режим, цель, кодировка, ящик, проблема в настройках, откуда настройки. Только владелец и администратор.
export function GET(request: Request) {
  return handle(async () => Response.json(await getPrinterStatus(await requireUser(request))));
}

// Сохранить настройки принтера магазина (E1): { mode, name?, host?, port?, codepage?, drawer? }. Они важнее .env.
export function PUT(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    await savePrinterSettings(user, await readJson(request));
    return Response.json(await getPrinterStatus(user));
  });
}

// Сбросить настройки магазина: снова работает .env.
export function DELETE(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    await resetPrinterSettings(user);
    return Response.json(await getPrinterStatus(user));
  });
}
