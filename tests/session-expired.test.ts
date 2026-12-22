import { POST as openPost } from "@/app/api/v1/shifts/open/route";
import { POST as salesPost } from "@/app/api/v1/sales/route";
import { newClientUuid, postSale } from "@/components/kassa/sale-api";
import { classifyLogin, logoutRequest, reloginRequest } from "@/components/kassa/session-api";
import { closeShiftRequest, openShiftRequest } from "@/components/kassa/shift-api";
import { messages } from "@/lib/i18n/messages";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const answer = (status: number, body: unknown) => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
};
const sale = { clientUuid: newClientUuid(), shiftId: "s", items: [{ productId: "p", qty: "1", unitPrice: "1000" }], payments: [{ method: "CASH" as const, amount: "1000" }] };
const expired = { error: { code: "UNAUTHENTICATED", message: "Not authenticated" } };

describe("истёкшая сессия: что отвечает сервер", () => {
  it("без входа продажа и открытие смены — 401 UNAUTHENTICATED", async () => {
    const req = (path: string) => new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    for (const res of [await salesPost(req("/api/v1/sales")), await openPost(req("/api/v1/shifts/open"))]) {
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe("UNAUTHENTICATED");
    }
  });
});

describe("истёкшая сессия: клиент кассы", () => {
  it("оплата: 401 — это «сессия истекла», а не неизвестная ошибка; чек не создан, повтор с тем же clientUuid безопасен", async () => {
    answer(401, expired);
    const r = await postSale(sale);
    expect(r).toEqual({ ok: false, messageKey: "pos.session.expired", retryable: true, refresh: false, sessionExpired: true });
  });

  it("оплата: другие ошибки по-прежнему не считаются истёкшей сессией", async () => {
    answer(403, { error: { code: "FORBIDDEN", message: "Forbidden" } });
    const r = await postSale(sale);
    expect(r).toMatchObject({ ok: false, messageKey: "error.forbidden", retryable: false });
    expect("sessionExpired" in r && r.sessionExpired).toBeFalsy();
    answer(422, { error: { code: "VALIDATION_ERROR", message: "Price has changed" } });
    expect(await postSale(sale)).toMatchObject({ messageKey: "pos.sale.error.price", refresh: true });
  });

  it("сетевая ошибка по-прежнему повторяемая и не про сессию", async () => {
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const r = await postSale(sale);
    expect(r).toEqual({ ok: false, messageKey: "error.network", retryable: true, refresh: false });
  });

  it("открытие и закрытие смены: 401 помечается как истёкшая сессия", async () => {
    answer(401, expired);
    expect(await openShiftRequest("r", "0")).toMatchObject({ ok: false, messageKey: "pos.session.expired", sessionExpired: true });
    expect(await closeShiftRequest("s", "0")).toMatchObject({ ok: false, messageKey: "pos.session.expired", sessionExpired: true });
    answer(409, { error: { code: "CONFLICT", message: "Register is busy", details: { reason: "RETRY" } } });
    const conflict = await openShiftRequest("r", "0");
    expect(conflict).toMatchObject({ ok: false, messageKey: "pos.shift.error.conflict", conflict: { reason: "RETRY" } });
    expect("sessionExpired" in conflict).toBe(false);
  });
});

describe("повторный вход", () => {
  it("разбор ответа входа", () => {
    expect(classifyLogin(200, { user: { id: "u1" } })).toEqual({ ok: true, userId: "u1" });
    expect(classifyLogin(200, {})).toEqual({ ok: false, messageKey: "error.unknown" });
    expect(classifyLogin(200, null)).toEqual({ ok: false, messageKey: "error.unknown" });
    expect(classifyLogin(401, null)).toEqual({ ok: false, messageKey: "error.invalidCredentials" });
    expect(classifyLogin(422, null)).toEqual({ ok: false, messageKey: "error.invalidCredentials" });
    expect(classifyLogin(429, null)).toEqual({ ok: false, messageKey: "error.rateLimited" });
    expect(classifyLogin(500, null)).toEqual({ ok: false, messageKey: "error.unknown" });
  });

  it("запрос входа уходит на /auth/login; пароль нигде, кроме тела запроса, не используется; сеть не ломает окно", async () => {
    const seen: { url: string; body: string }[] = [];
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      seen.push({ url, body: init.body });
      return new Response(JSON.stringify({ user: { id: "u1" } }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await reloginRequest("a@b.uz", "secret-pass")).toEqual({ ok: true, userId: "u1" });
    expect(seen[0].url).toBe("/api/v1/auth/login");
    expect(JSON.parse(seen[0].body)).toEqual({ login: "a@b.uz", password: "secret-pass" });

    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await reloginRequest("a@b.uz", "x")).toEqual({ ok: false, messageKey: "error.network" });
    await expect(logoutRequest()).resolves.toBeUndefined();
  });
});

describe("тексты окна «Сессия истекла» (ru и uz-Latn)", () => {
  const keys = [
    "pos.session.expired",
    "pos.session.title",
    "pos.session.hint",
    "pos.session.login",
    "pos.session.password",
    "pos.session.submit",
    "pos.session.error.otherUser",
    "pos.session.restored",
  ] as const;
  const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

  it("все ключи есть в обоих языках с одинаковыми подстановками", () => {
    for (const key of keys) {
      expect(messages.ru[key].trim()).not.toBe("");
      expect(messages["uz-Latn"][key].trim()).not.toBe("");
      expect(placeholders(messages["uz-Latn"][key])).toEqual(placeholders(messages.ru[key]));
    }
    expect(placeholders(messages.ru["pos.session.hint"])).toEqual(["{name}"]);
  });
});
