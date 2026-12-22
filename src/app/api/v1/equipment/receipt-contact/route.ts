import { requireUser } from "@/lib/auth-request";
import { handle, readJson } from "@/lib/errors";
import { getReceiptContact, saveReceiptContact } from "@/modules/equipment/receipt-contact";

// Телефон магазина на чеке. Только владелец и администратор (право printer.manage).
// GET -> { phone | null }; PUT { phone } -> { phone | null } (пустая строка убирает телефон с чека).
export function GET(request: Request) {
  return handle(async () => Response.json(await getReceiptContact(await requireUser(request))));
}

export function PUT(request: Request) {
  return handle(async () => Response.json(await saveReceiptContact(await requireUser(request), await readJson(request))));
}
