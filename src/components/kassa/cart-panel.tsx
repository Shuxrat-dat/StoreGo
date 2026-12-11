"use client";

import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyInput } from "@/lib/money-input";
import { accrualForLines } from "@/modules/loyalty/math";
import {
  ArrowLeft,
  Banknote,
  Calculator,
  Check,
  CreditCard,
  HandCoins,
  Layers,
  Minus,
  PauseCircle,
  Plus,
  ShoppingBasket,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/format";
import { useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import type { PosProduct } from "@/modules/inventory/service";
import { coinsLimit } from "./coins";
import { NumPadDialog } from "./numpad-dialog";
import { ProductThumb } from "./product-thumb";
import {
  formatQty,
  lineKey,
  lineSom,
  money,
  parseQty,
  parseSom,
  stepMilli,
  stockText,
  type CartLine,
} from "./cart";

export type PayMethod = "cash" | "card" | "mixed";
// Готовый к отправке набор оплат и сдача (сдача только для наличных, на сервер не отправляется).
export type PaymentPlan = {
  payments: { method: "CASH" | "CARD" | "COINS" | "DEBT"; amount: string }[];
  change: bigint;
};

// Клиент чека и правила монет магазина (K2a); null — клиента нет или монеты недоступны.
export type LoyaltyView = { customerId: string; balance: number; maxRedeemPercent: string; accrualPercent: string };

const METHODS: { id: PayMethod; icon: LucideIcon }[] = [
  { id: "cash", icon: Banknote },
  { id: "card", icon: CreditCard },
  { id: "mixed", icon: Layers },
];
const QUICK_AMOUNTS = [
  BigInt(50000),
  BigInt(100000),
  BigInt(200000),
  BigInt(500000),
];
const SHORT = "[@media(max-height:859px)]";
const som = (v: bigint) => `${v}.00`;

// Поле количества в строке корзины: можно ввести вес вручную (1,25 кг). Неверный ввод откатывается.
function QtyInput({
  line,
  name,
  allowsFraction,
  unitLabel,
  onSetQty,
}: {
  line: CartLine;
  name: string;
  // У строки упаковки — только целое число упаковок, подпись — название упаковки (F1b).
  allowsFraction: boolean;
  unitLabel: string;
  onSetQty: (qtyMilli: number) => void;
}) {
  const { t } = useT();
  const [text, setText] = useState(formatQty(line.qtyMilli));
  // Цифровая панель (сенсорный экран): касание пальцем открывает её вместо экранной клавиатуры Windows.
  const [padOpen, setPadOpen] = useState(false);
  function commit() {
    const qty = parseQty(text, allowsFraction);
    if (qty === null) setText(formatQty(line.qtyMilli));
    else if (qty !== line.qtyMilli) onSetQty(qty);
  }
  return (
    <>
      <label className="flex items-center gap-1">
        <input
          inputMode="decimal"
          value={text}
          aria-label={`${t("pos.cart.qty")}: ${name}`}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onPointerDown={(e) => {
            if (e.pointerType !== "touch") return;
            e.preventDefault();
            setPadOpen(true);
          }}
          onKeyDown={(e) =>
            e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()
          }
          className="h-11 w-12 bg-transparent text-right text-[13px] font-semibold tabular-nums outline-none"
        />
        <span className="max-w-16 truncate text-[13px] font-medium text-pos-muted">
          {unitLabel}
        </span>
      </label>
      {padOpen && (
        <NumPadDialog
          title={name}
          initial={formatQty(line.qtyMilli).replace(",", ".")}
          options={{ decimals: allowsFraction ? 3 : 0, maxInt: 7 }}
          display={(raw) => `${raw.replace(".", ",")} ${unitLabel}`}
          onCancel={() => setPadOpen(false)}
          onDone={(raw) => {
            setPadOpen(false);
            const qty = parseQty(raw, allowsFraction);
            if (qty !== null && qty !== line.qtyMilli) onSetQty(qty);
          }}
        />
      )}
    </>
  );
}

export function CartPanel({
  lines,
  byId,
  paying,
  onQty,
  onSetQty,
  onRemove,
  onToPiece,
  canOverridePrice = false,
  onSetPrice,
  onClear,
  onPay,
  customerSlot,
  loyalty = null,
  boosters = {},
  debt = null,
  held = null,
  open = false,
  onClose,
}: {
  // На телефоне корзина — панель на весь экран: показывается, когда open; от md и шире всегда рядом с каталогом.
  open?: boolean;
  onClose?: () => void;
  lines: CartLine[];
  byId: Map<string, PosProduct>;
  paying: boolean;
  // key — ключ строки (lineKey): товар или товар + упаковка.
  onQty: (key: string, deltaMilli: number, minMilli: number) => void;
  onSetQty: (key: string, qtyMilli: number) => void;
  onRemove: (key: string) => void;
  // «Поштучно» на строке упаковки (F1b).
  onToPiece: (key: string) => void;
  // Ручная цена строки (G3); null — вернуть цену каталога.
  canOverridePrice?: boolean;
  onSetPrice?: (key: string, price: string | null) => void;
  onClear: () => void;
  onPay: (plan: PaymentPlan) => void;
  // Выбор клиента чека (K1); есть только на тарифе с клиентской базой.
  customerSlot?: React.ReactNode;
  loyalty?: LoyaltyView | null;
  // Ускорители на сегодня (K2b): товар -> множитель в десятых; нужны для подсказки «Будет начислено».
  boosters?: Record<string, number>;
  // В долг (насия, H1): есть, когда в чеке клиент и у пользователя есть право продавать в долг.
  debt?: { customerId: string } | null;
  // Отложенный чек (H5): сколько отложено, лимит и действия; null — нет смены.
  held?: { count: number; max: number; onHold: () => void; onShow: () => void } | null;
}) {
  const { t, unit } = useT();
  const [method, setMethod] = useState<PayMethod>("cash");
  const [received, setReceived] = useState("");
  const [receivedPad, setReceivedPad] = useState(false);
  const [cardPart, setCardPart] = useState("");
  // Монеты, которыми клиент платит часть чека. Ввод привязан к клиенту: другой клиент — поле пустое.
  const [coinsState, setCoinsState] = useState({ customerId: "", text: "" });
  const coinsInput = coinsState.customerId === (loyalty?.customerId ?? "") ? coinsState.text : "";
  const setCoinsInput = (text: string) => setCoinsState({ customerId: loyalty?.customerId ?? "", text });
  // Часть чека в долг. Ввод привязан к клиенту: другой клиент — поле пустое.
  const [debtState, setDebtState] = useState({ customerId: "", text: "" });
  const debtInput = debt && debtState.customerId === debt.customerId ? debtState.text : "";
  const setDebtInput = (text: string) => setDebtState({ customerId: debt?.customerId ?? "", text });
  const cur = t("pos.currency");
  // Строка, для которой открыта цифровая панель «Введите цену» (G3).
  const [priceFor, setPriceFor] = useState<{ key: string; name: string; price: string } | null>(null);

  // Строка упаковки берёт цену упаковки; упаковку удалили из каталога — строка не показывается и не продаётся.
  const rows = lines.flatMap((l) => {
    const p = byId.get(l.productId);
    const pkg = l.packageId ? (p?.packages.find((k) => k.id === l.packageId) ?? null) : null;
    if (!p || (l.packageId && !pkg)) return [];
    const catalog = pkg ? pkg.salePrice : p.salePrice;
    const price = l.price ?? catalog;
    return [{ key: lineKey(l), line: l, product: p, pkg, price, catalog, sum: lineSom(price, l.qtyMilli) }];
  });
  const total = rows.reduce((s, r) => s + r.sum, BigInt(0));

  // Монеты (K2a): часть чека оплачивается монетами в пределах баланса и доли чека; остальное — деньгами.
  const limit = loyalty ? coinsLimit(total, loyalty.balance, loyalty.maxRedeemPercent) : 0;
  const coinsParsed = coinsInput.trim() === "" ? BigInt(0) : parseSom(coinsInput);
  const coinsInvalid = coinsParsed === null || coinsParsed > BigInt(limit);
  const coinsUsed = coinsInvalid ? BigInt(0) : coinsParsed;
  // В долг (H1): не больше того, что осталось после монет; остальное — деньгами сейчас. Лимита долга нет (D91).
  const debtMax = total - coinsUsed;
  const debtParsed = debtInput.trim() === "" ? BigInt(0) : parseSom(debtInput);
  const debtInvalid = debtParsed === null || debtParsed > debtMax;
  const debtUsed = debtInvalid ? BigInt(0) : debtParsed;
  const due = total - coinsUsed - debtUsed;

  // План оплаты: наличные — «Принято» не меньше суммы к оплате деньгами (пусто = без сдачи); смешанная — часть картой, остаток
  // наличными. Если монеты покрывают весь чек, оплата только монетами.
  let plan: PaymentPlan | null = null;
  let shortage = false;
  const coinsPayment = [
    ...(coinsUsed > BigInt(0) ? [{ method: "COINS" as const, amount: som(coinsUsed) }] : []),
    ...(debtUsed > BigInt(0) ? [{ method: "DEBT" as const, amount: som(debtUsed) }] : []),
  ];
  if (total > BigInt(0) && !coinsInvalid && !debtInvalid) {
    if (due === BigInt(0)) {
      plan = { payments: coinsPayment, change: BigInt(0) };
    } else if (method === "card") {
      plan = {
        payments: [{ method: "CARD", amount: som(due) }, ...coinsPayment],
        change: BigInt(0),
      };
    } else {
      const card = method === "mixed" ? parseSom(cardPart) : BigInt(0);
      const cardOk =
        method === "cash" ||
        (card !== null && card > BigInt(0) && card < due);
      const cashDue = due - (card ?? BigInt(0));
      const got = received.trim() === "" ? cashDue : parseSom(received);
      if (cardOk && got !== null) {
        if (got < cashDue) shortage = true;
        else
          plan = {
            payments: [
              { method: "CASH", amount: som(cashDue) },
              ...(method === "mixed" && card
                ? [{ method: "CARD" as const, amount: som(card) }]
                : []),
              ...coinsPayment,
            ],
            change: got - cashDue,
          };
      }
    }
  }
  const cashDue =
    method === "mixed" ? due - (parseSom(cardPart) ?? BigInt(0)) : due;
  const boosted = rows.some((r) => boosters[r.product.id]);
  const earn =
    loyalty && total > BigInt(0)
      ? accrualForLines({
          lines: rows.map((r) => ({ lineTotal: Number(r.sum), multiplierTenths: boosters[r.product.id] ?? 10 })),
          moneyPaid: Number(due),
          accrualPercent: loyalty.accrualPercent,
        })
      : 0;

  // F9 — провести оплату, как кнопка.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "F9") return;
      e.preventDefault();
      if (plan && !paying) onPay(plan);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <aside
      className={`${open ? "flex" : "hidden"} fixed inset-0 z-30 w-full flex-col overflow-y-auto bg-white md:static md:z-auto md:flex md:w-[360px] md:shrink-0 md:overflow-visible md:rounded-2xl md:border md:border-pos-line md:shadow-pos-card min-[1600px]:w-[420px]`}
    >
      <div className="flex items-center justify-between px-4 pb-1 pt-4">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("pos.cart.close")}
            className="mr-2 flex size-11 shrink-0 items-center justify-center rounded-xl border border-pos-line text-pos-ink md:hidden"
          >
            <ArrowLeft className="size-5" aria-hidden />
          </button>
        )}
        <h2 className="flex flex-1 items-center gap-2 text-lg font-bold md:flex-none">
          <ShoppingBasket className="size-5" aria-hidden />
          {t("pos.cart.title")} ({rows.length})
        </h2>
        <button
          type="button"
          onClick={onClear}
          disabled={rows.length === 0 || paying}
          className="flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-pos-danger hover:bg-pos-danger-soft disabled:opacity-50"
        >
          <Trash2 className="size-4" aria-hidden />
          {t("pos.cart.clear")}
        </button>
      </div>
      {held && (
        <div className="mx-4 mt-1 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={held.onHold}
            disabled={paying || rows.length === 0 || held.count >= held.max}
            title={held.count >= held.max ? t("pos.held.limit", { n: held.max }) : undefined}
            className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-pos-line text-sm font-semibold hover:bg-pos-tint disabled:opacity-50"
          >
            <PauseCircle className="size-4" aria-hidden />
            {t("pos.held.hold")}
          </button>
          <button
            type="button"
            onClick={held.onShow}
            disabled={paying || held.count === 0}
            className={`flex h-11 items-center justify-center rounded-lg border text-sm font-semibold disabled:opacity-50 ${held.count > 0 ? "border-pos-primary text-pos-primary hover:bg-pos-primary-soft" : "border-pos-line"}`}
          >
            {t("pos.held.list", { n: held.count })}
          </button>
        </div>
      )}
      {customerSlot}

      {priceFor && onSetPrice && (
        <NumPadDialog
          title={t("pos.cart.priceTitle", { name: priceFor.name })}
          hint={t("pos.cart.priceHint")}
          initial={priceFor.price.split(".")[0]}
          options={{ decimals: 0, maxInt: 12 }}
          display={(raw) => `${money(BigInt(raw || "0"))} ${cur}`}
          onCancel={() => setPriceFor(null)}
          onDone={(raw) => {
            const value = parseSom(raw);
            setPriceFor(null);
            if (value !== null && value > BigInt(0)) onSetPrice(priceFor.key, `${value}.00`);
          }}
        />
      )}
      <ul className="min-h-[96px] flex-1 divide-y divide-pos-line overflow-y-auto px-4">
        {rows.length === 0 && (
          <li className="py-10 text-center text-sm text-pos-muted">
            {t("pos.cart.empty")}
          </li>
        )}
        {rows.map(({ key, line, product: p, pkg, price, catalog, sum }) => {
          const allowsFraction = pkg ? false : p.allowsFraction;
          const step = stepMilli(allowsFraction);
          const unitLabel = pkg ? pkg.name : unit(p.unitCode);
          return (
            <li
              key={key}
              className={`flex items-center gap-3 py-2.5 ${SHORT}:py-2`}
            >
              <ProductThumb
                name={p.name}
                src={p.imageUrl}
                sizes="44px"
                className="hidden size-11 rounded-lg min-[1600px]:block"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-semibold">
                    {p.name}
                  </span>
                  <span className="shrink-0 text-sm font-bold tabular-nums">
                    {money(sum)}{" "}
                    <span className="text-xs font-medium text-pos-muted">
                      {cur}
                    </span>
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs text-pos-muted">
                    {line.price && <s className="mr-1">{formatMoney(catalog, cur)}</s>}
                    {canOverridePrice && onSetPrice ? (
                      <button
                        type="button"
                        disabled={paying}
                        onClick={() => setPriceFor({ key, name: p.name, price })}
                        aria-label={t("pos.cart.priceEdit", { name: p.name })}
                        className={`min-h-8 rounded px-1 font-semibold underline decoration-dotted underline-offset-2 ${line.price ? "text-pos-primary" : "text-pos-ink"}`}
                      >
                        {formatMoney(price, cur)}
                      </button>
                    ) : (
                      formatMoney(price, cur)
                    )}
                    /{unitLabel}
                    {pkg && ` · ${t("pos.cart.packOf", { qty: stockText(pkg.qty), unit: unit(p.unitCode) })}`}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex items-center rounded-lg border border-pos-line">
                      <button
                        type="button"
                        aria-label={t("pos.cart.minus")}
                        disabled={paying}
                        onClick={() => onQty(key, -step, step)}
                        className="flex size-11 items-center justify-center rounded-l-lg text-pos-muted hover:bg-pos-tint hover:text-pos-ink"
                      >
                        <Minus className="size-5" aria-hidden />
                      </button>
                      <QtyInput
                        key={line.qtyMilli}
                        line={line}
                        name={p.name}
                        allowsFraction={allowsFraction}
                        unitLabel={unitLabel}
                        onSetQty={(q) => onSetQty(key, q)}
                      />
                      <button
                        type="button"
                        aria-label={t("pos.cart.plus")}
                        disabled={paying}
                        onClick={() => onQty(key, step, step)}
                        className="flex size-11 items-center justify-center rounded-r-lg text-pos-muted hover:bg-pos-tint hover:text-pos-ink"
                      >
                        <Plus className="size-5" aria-hidden />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`${t("pos.cart.remove")}: ${p.name}`}
                      disabled={paying}
                      onClick={() => onRemove(key)}
                      className="flex size-11 items-center justify-center rounded-lg text-pos-muted hover:bg-pos-danger-soft hover:text-pos-danger"
                    >
                      <Trash2 className="size-5" aria-hidden />
                    </button>
                  </div>
                </div>
                {line.price && onSetPrice && (
                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => onSetPrice(key, null)}
                    className="mt-1.5 flex h-11 w-full items-center justify-center rounded-lg border border-pos-line text-sm font-semibold text-pos-muted hover:bg-pos-tint"
                  >
                    {t("pos.cart.priceReset", { price: formatMoney(catalog, cur) })}
                  </button>
                )}
                {pkg && (
                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => onToPiece(key)}
                    className="mt-1.5 flex h-11 w-full items-center justify-center rounded-lg border border-pos-primary text-sm font-semibold text-pos-primary hover:bg-pos-primary-soft disabled:opacity-50"
                  >
                    {t("pos.cart.byPiece", { price: formatMoney(p.salePrice, cur) })}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div
        className={`flex flex-col gap-3 border-t border-pos-line p-4 ${SHORT}:gap-2 ${SHORT}:p-3`}
      >
        <div
          className={`flex items-baseline justify-between rounded-xl bg-pos-tint p-3 ${SHORT}:p-2.5`}
        >
          <span className="text-base font-bold">{t("pos.total")}</span>
          <span className="text-[32px] font-extrabold leading-none tabular-nums">
            {money(total)}{" "}
            <span className="text-base font-bold text-pos-muted">{cur}</span>
          </span>
        </div>

        {loyalty && total > BigInt(0) && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-pos-line p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-pos-muted">{t("pos.coins.balance", { n: money(BigInt(loyalty.balance)) })}</span>
              {limit > 0 && <span className="text-xs text-pos-muted">{t("pos.coins.max", { n: money(BigInt(limit)) })}</span>}
            </div>
            {limit > 0 && (
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="pos-coins" className="font-medium">
                  {t("pos.coins.spend")}
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => setCoinsInput(String(limit))}
                    className="h-11 rounded-lg border border-pos-line px-3 text-xs font-semibold hover:border-pos-primary/40"
                  >
                    {t("pos.coins.all")}
                  </button>
                  <div className={`flex h-11 w-[130px] items-center rounded-lg border px-3 focus-within:border-pos-primary ${coinsInvalid ? "border-pos-danger" : "border-pos-line"}`}>
                    <MoneyInput
                      bare
                      decimals={0}
                      id="pos-coins"
                      value={coinsInput}
                      disabled={paying}
                      onValueChange={setCoinsInput}
                      className="min-w-0 flex-1 bg-transparent text-right text-sm font-semibold tabular-nums outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
            {coinsInvalid && (
              <p role="alert" className="text-xs font-semibold text-pos-danger">
                {t("pos.coins.tooMuch", { n: money(BigInt(limit)) })}
              </p>
            )}
            {coinsUsed > BigInt(0) && (
              <div className="flex justify-between font-semibold">
                <span>{t("pos.coins.dueMoney")}</span>
                <span className="tabular-nums">
                  {money(due)} {cur}
                </span>
              </div>
            )}
            {earn > 0 && <p className="text-xs text-pos-success">{t(boosted ? "pos.coins.earnBoost" : "pos.coins.earn", { n: money(BigInt(earn)) })}</p>}
          </div>
        )}

        {debt && total > BigInt(0) && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-pos-line p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="pos-debt" className="flex items-center gap-1.5 font-medium">
                <HandCoins className="size-4 text-pos-danger" aria-hidden />
                {t("pos.debt.part")}
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={paying || debtMax <= BigInt(0)}
                  onClick={() => setDebtInput(String(debtMax))}
                  className="h-11 rounded-lg border border-pos-line px-3 text-xs font-semibold hover:border-pos-primary/40 disabled:opacity-50"
                >
                  {t("pos.debt.all")}
                </button>
                <div className={`flex h-11 w-[130px] items-center rounded-lg border px-3 focus-within:border-pos-primary ${debtInvalid ? "border-pos-danger" : "border-pos-line"}`}>
                  <MoneyInput
                    bare
                    decimals={0}
                    id="pos-debt"
                    value={debtInput}
                    disabled={paying}
                    onValueChange={setDebtInput}
                    className="min-w-0 flex-1 bg-transparent text-right text-sm font-semibold tabular-nums outline-none"
                  />
                </div>
              </div>
            </div>
            {debtInvalid && (
              <p role="alert" className="text-xs font-semibold text-pos-danger">
                {t("pos.debt.tooMuch", { n: money(debtMax) })}
              </p>
            )}
            {debtUsed > BigInt(0) && (
              <div className="flex justify-between font-semibold">
                <span>{t("pos.debt.dueMoney")}</span>
                <span className="tabular-nums">
                  {money(due)} {cur}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5">
          {METHODS.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={method === id}
              disabled={paying}
              onClick={() => setMethod(id)}
              className={`flex h-12 flex-col items-center justify-center gap-1 rounded-lg border text-xs font-semibold leading-none ${SHORT}:h-11 ${
                method === id
                  ? "border-pos-primary bg-pos-primary text-white shadow-pos-card"
                  : "border-pos-line bg-white text-pos-ink hover:border-pos-primary/40"
              }`}
            >
              <Icon className="size-[18px]" aria-hidden />
              <span className="max-w-full truncate px-0.5">
                {t(`pos.pay.${id}` as MessageKey)}
              </span>
            </button>
          ))}
        </div>

        {method === "mixed" && (
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="pos-card-part"
              className="text-sm font-medium text-pos-muted"
            >
              {t("pos.pay.cardPart")}
            </label>
            <div className="flex h-11 w-[200px] items-center rounded-lg border border-pos-line px-3 focus-within:border-pos-primary">
              <MoneyInput
                bare
                decimals={0}
                id="pos-card-part"
                value={cardPart}
                disabled={paying}
                onValueChange={setCardPart}
                className="min-w-0 flex-1 bg-transparent text-right text-sm font-semibold tabular-nums outline-none"
              />
              <span className="ml-1.5 w-7 text-xs text-pos-muted">{cur}</span>
            </div>
          </div>
        )}

        {method !== "card" && (
          <>
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="pos-received"
                className="text-sm font-medium text-pos-muted"
              >
                {method === "mixed" ? t("pos.pay.cashPart") : t("pos.received")}
              </label>
              <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={paying}
                aria-label={t("pos.pad.open")}
                title={t("pos.pad.open")}
                onClick={() => setReceivedPad(true)}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-pos-line bg-white text-pos-muted hover:border-pos-primary/40 hover:text-pos-primary disabled:opacity-50"
              >
                <Calculator className="size-5" aria-hidden />
              </button>
              <div
                className="flex h-11 w-[200px] items-center rounded-lg border border-pos-line px-3 focus-within:border-pos-primary"
                onPointerDown={(e) => {
                  if (e.pointerType !== "touch" || paying) return;
                  e.preventDefault();
                  setReceivedPad(true);
                }}
              >
                <MoneyInput
                  bare
                  decimals={0}
                  id="pos-received"
                  value={received}
                  placeholder={cashDue > BigInt(0) ? money(cashDue) : ""}
                  disabled={paying}
                  onValueChange={setReceived}
                  className="min-w-0 flex-1 bg-transparent text-right text-sm font-semibold tabular-nums outline-none placeholder:text-pos-muted"
                />
                <span className="ml-1.5 w-7 text-xs text-pos-muted">{cur}</span>
              </div>
              </div>
            </div>
            <div className="hidden grid-cols-5 gap-1.5 [@media(min-height:860px)]:grid">
              <button
                type="button"
                disabled={paying}
                onClick={() => setReceived("")}
                className={`h-11 rounded-lg border text-xs font-semibold ${
                  received === ""
                    ? "border-pos-primary bg-pos-primary-soft text-pos-primary"
                    : "border-pos-line bg-white hover:border-pos-primary/40"
                }`}
              >
                {t("pos.pay.exact")}
              </button>
              {QUICK_AMOUNTS.map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  disabled={paying}
                  onClick={() => setReceived(String(v))}
                  className={`h-11 rounded-lg border text-xs font-semibold tabular-nums ${
                    received === String(v)
                      ? "border-pos-primary bg-pos-primary-soft text-pos-primary"
                      : "border-pos-line bg-white hover:border-pos-primary/40"
                  }`}
                >
                  {money(v)}
                </button>
              ))}
            </div>
            <div
              className={`flex items-center justify-between rounded-xl px-3 py-2.5 ${SHORT}:py-1.5 ${shortage ? "bg-pos-danger-soft" : "bg-pos-success-soft"}`}
            >
              <span className="text-sm font-bold">
                {shortage ? t("pos.pay.notEnough") : t("pos.change")}
              </span>
              {!shortage && (
                <span className="text-xl font-extrabold tabular-nums text-pos-success">
                  {money(plan?.change ?? BigInt(0))} {cur}
                </span>
              )}
            </div>
          </>
        )}

        <button
          type="button"
          disabled={!plan || paying}
          onClick={() => plan && onPay(plan)}
          className={`flex h-14 items-center justify-center gap-2 rounded-xl bg-pos-success text-lg font-bold text-white shadow-pos-card hover:brightness-110 disabled:opacity-50 ${SHORT}:h-12`}
        >
          <Check className="size-6" aria-hidden />
          {paying ? t("pos.pay.processing") : t("pos.submit")}
        </button>
      </div>
      {receivedPad && (
        <NumPadDialog
          title={method === "mixed" ? t("pos.pay.cashPart") : t("pos.received")}
          hint={cashDue > BigInt(0) ? t("pos.pad.due", { sum: money(cashDue) }) : undefined}
          initial={received}
          options={{ decimals: 0, maxInt: 12 }}
          display={formatMoneyInput}
          onCancel={() => setReceivedPad(false)}
          onDone={(raw) => {
            setReceivedPad(false);
            setReceived(raw);
          }}
        />
      )}
    </aside>
  );
}
