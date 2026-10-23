import { ZodError } from "zod";

// Формат ответа об ошибке — docs/API.md.
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    // Необязательные подробности для клиента (например, кто занял кассу); без секретов.
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function errorResponse(code: ErrorCode, message: string, details?: Record<string, unknown>) {
  return Response.json({ error: { code, message, ...(details ? { details } : {}) } }, { status: STATUS[code] });
}

// Общая обёртка для тонких route handlers.
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError) return errorResponse(e.code, e.message, e.details);
    if (e instanceof ZodError) {
      return errorResponse("VALIDATION_ERROR", e.issues.map((i) => i.message).join("; "));
    }
    console.error(e);
    return errorResponse("INTERNAL", "Internal error");
  }
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", "Invalid JSON body");
  }
}
