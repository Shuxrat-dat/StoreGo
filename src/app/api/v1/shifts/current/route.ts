import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getCurrentShift } from "@/modules/shifts/service";

export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    return Response.json({ shift: await getCurrentShift(user) });
  });
}
