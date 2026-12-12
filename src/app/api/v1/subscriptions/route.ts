import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getSubscriptionDetails, getSubscriptionPaymentHistory } from "@/modules/subscriptions/service";

// Информация о подписке текущего магазина и история оплат
export function GET(request: Request) {
  return handle(async () => {
    const user = await requireUser(request);
    const subscription = await getSubscriptionDetails(user.tenantId);
    const history = await getSubscriptionPaymentHistory(user.tenantId);
    return Response.json({ subscription, history });
  });
}
