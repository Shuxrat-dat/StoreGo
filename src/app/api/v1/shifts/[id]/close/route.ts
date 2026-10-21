import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { closeShift } from "@/modules/shifts/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json(await closeShift(user, (await params).id, await readJson(request)));
  });
}
