import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { createLeadSchema } from "./schema";

const MIN_KEY_LENGTH = 16;

// Приём заявок включается только заданным ключом: его знает сервер лендинга, браузер посетителя — нет.
function configuredKey(): string {
  const key = process.env.LEADS_API_KEY ?? "";
  if (key.length < MIN_KEY_LENGTH) throw new AppError("INTERNAL", "Lead intake is not configured");
  return key;
}

const sha256 = (value: string) => createHash("sha256").update(value).digest();

// Сравнение за постоянное время; хэширование выравнивает длины.
function assertKey(expected: string, provided: string | null) {
  if (!provided || !timingSafeEqual(sha256(provided), sha256(expected))) {
    throw new AppError("UNAUTHENTICATED", "Invalid API key");
  }
}

// В базе хранится только HMAC IP: сам адрес не сохраняется.
export function hashClientIp(key: string, ip: string): string {
  return createHmac("sha256", key).update(ip).digest("hex");
}

export type LeadRequestContext = { apiKey: string | null; clientIp: string | null };

// Создаёт заявку. Повтор открытой заявки с тем же телефоном не создаёт строку (created: false);
// вызывающий отвечает одинаково в обоих случаях, чтобы не раскрывать наличие заявки.
export async function createLead(ctx: LeadRequestContext, raw: unknown) {
  const key = configuredKey();
  assertKey(key, ctx.apiKey);
  const input = createLeadSchema.parse(raw);
  const ip = (ctx.clientIp ?? "").trim().slice(0, 64) || "unknown";
  const ipHash = hashClientIp(key, ip);

  try {
    const rows = await prisma.$queryRaw<{ created: boolean }[]>`
      SELECT lead_create(
        ${input.name}, ${input.phone}, ${input.storeName}, ${input.city}, ${input.productsRange},
        ${input.comment}, ${input.intent}, ${input.plan}::text, ${ipHash}
      ) AS created`;
    return { created: rows[0]?.created === true };
  } catch (e) {
    if (e instanceof Error && e.message.includes("LEAD_RATE_LIMITED")) {
      throw new AppError("RATE_LIMITED", "Too many requests, try again later");
    }
    throw e;
  }
}
