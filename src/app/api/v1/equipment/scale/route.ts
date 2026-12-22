import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { deleteScaleProfile, getScaleProfile, saveScaleProfile } from "@/modules/equipment/scale";

// Профиль весовой этикетки магазина (T23, E3). Только владелец и администратор (право printer.manage).
// GET -> { profile | null }; PUT { profile, samples: [{code, value}] } -> { profile } (профиль должен разбирать все образцы); DELETE -> { profile: null }.
export function GET(request: Request) {
  return handle(async () => Response.json(await getScaleProfile(await requireUser(request))));
}

export function PUT(request: Request) {
  return handle(async () => Response.json(await saveScaleProfile(await requireUser(request), await readJson(request))));
}

export function DELETE(request: Request) {
  return handle(async () => Response.json(await deleteScaleProfile(await requireUser(request))));
}
