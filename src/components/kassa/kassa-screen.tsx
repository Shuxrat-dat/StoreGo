"use client";

import { ShoppingBasket, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n/client";
import type { WeightedProfile } from "@/lib/weighted-barcode";
import type { PosCategory, PosProduct } from "@/modules/inventory/service";
import { BottomStrip } from "./bottom-strip";
import { addToCart, changeQty, findByBarcode, money, packageToPiece, qtyToApi, removeLine, setLinePrice, setQty, type CartLine } from "./cart";
import { CartPanel, type LoyaltyView, type PaymentPlan } from "./cart-panel";
import { Catalog, matchesQuery } from "./catalog";
import { CustomerPicker, type CustomerChoice } from "./customer-picker";
import { DebtPayDialog } from "./debt-pay-dialog";
import { HeldCartsDialog } from "./held-carts-dialog";
import { heldKey, holdCart, MAX_HELD, parseHeld, readHeldRaw, removeHeld, subscribeHeld, takeCart, writeHeld, type HeldCart } from "./held-carts";
import { QuickProductDialog } from "./quick-product-dialog";
import { ReceiptDialog } from "./receipt-dialog";
import { newClientUuid, postSale, type ReceiptView } from "./sale-api";
import { EMPTY_CAPTURE, feedKey, isEditableTarget } from "./scan-capture";
import { CloseShiftDialog, OpenShiftDialog } from "./shift-dialogs";
import type { RegisterOption, ShiftView } from "./shift-api";
import { SessionExpiredDialog } from "./session-expired-dialog";
import { resolveWeightedScan } from "./weighted-scan";
import { ShiftReceiptsDialog } from "./shift-receipts-dialog";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

// Экран кассы: каталог и остатки из БД, продажа через POST /api/v1/sales (атомарно на сервере).
export function KassaScreen({
  storeName,
  userId,
  userName,
  roleLabel,
  shift,
  registers,
  products: catalogProducts,
  categories,
  scaleProfile,
  recentSales,
  directPrint,
  receiptPhone = null,
  customersEnabled,
  loyaltySettings,
  boosters,
  canOverridePrice,
  canDebt = false,
}: {
  storeName: string;
  userId: string;
  userName: string;
  roleLabel: string;
  shift: ShiftView | null;
  registers: RegisterOption[];
  products: PosProduct[];
  categories: PosCategory[];
  // Формат весовой этикетки магазина (T23); null — не настроен, весовые этикетки не распознаются.
  scaleProfile: WeightedProfile | null;
  recentSales: ReceiptView[];
  // Прямая печать на принтер включена в настройках сервера (PRINTER_MODE).
  directPrint: boolean;
  // Телефон магазина внизу чека («Оборудование → Принтер»).
  receiptPhone?: string | null;
  // Тариф с клиентской базой и право на клиентов: на кассе есть выбор клиента чека (K1).
  customersEnabled: boolean;
  // Правила монет магазина (K2a); null — монеты недоступны на тарифе.
  loyaltySettings: { maxRedeemPercent: string; accrualPercent: string } | null;
  // Ускорители монет на сегодня (K2b): товар -> множитель в десятых.
  boosters: Record<string, number>;
  // Ручная цена в чеке (G3): владелец и администратор — всегда, кассир — с разрешением владельца. Сервер проверяет ещё раз.
  canOverridePrice: boolean;
  // Продажа в долг (H1): владелец и администратор — всегда, кассир — с разрешением владельца. Сервер проверяет ещё раз.
  canDebt?: boolean;
}) {
  const { t } = useT();
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);
  // Один clientUuid на попытку оплаты одной корзины: повтор после сбоя сети не создаст дубль.
  const pendingUuid = useRef<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<CustomerChoice | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  // Сессия истекла: поверх кассы окно входа, корзина и смена остаются как были.
  const [expired, setExpired] = useState(false);
  const [info, setInfo] = useState<string>();
  const [paying, setPaying] = useState(false);
  // Телефон: корзина открывается поверх каталога (от md и шире не используется).
  const [cartOpen, setCartOpen] = useState(false);
  const [done, setDone] = useState<{ receipt: ReceiptView; change: bigint } | null>(null);
  const [saleCount, setSaleCount] = useState(0);
  // Повторная печать чека из списка «Последние чеки».
  const [copy, setCopy] = useState<ReceiptView | null>(null);
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  // Окно «Погасить долг» для выбранного клиента (H1).
  const [debtPayOpen, setDebtPayOpen] = useState(false);
  // Товары, заведённые на кассе после загрузки страницы: сразу доступны для скана и поиска. После обновления страницы приходят из каталога.
  const [addedProducts, setAddedProducts] = useState<PosProduct[]>([]);
  const products = useMemo(() => {
    const ids = new Set(catalogProducts.map((p) => p.id));
    return [...catalogProducts, ...addedProducts.filter((p) => !ids.has(p.id))];
  }, [catalogProducts, addedProducts]);
  // Окно «Добавить товар»: штрихкод из скана (null — без штрихкода) и название, если товар без цены уже есть в базе.
  const [quick, setQuick] = useState<{ code: string | null; name: string } | null>(null);
  // Кнопка «Добавить товар» в сообщении «не найден»: показывается, только пока на экране именно это сообщение.
  const [addOffer, setAddOffer] = useState<{ code: string; name: string; msg: string } | null>(null);
  // Отложенные чеки (H5, D96): только на этой кассе (localStorage), до MAX_HELD, отдельно для смены и кассира.
  const [heldOpen, setHeldOpen] = useState(false);
  const storageKey = shift ? heldKey(userId, shift.id) : null;
  // Внешнее хранилище браузера: на сервере списка нет (null), в браузере — строка из localStorage этой смены.
  const heldRaw = useSyncExternalStore(subscribeHeld, () => readHeldRaw(storageKey), () => null);
  const held = useMemo(() => parseHeld<CustomerChoice>(heldRaw), [heldRaw]);
  function saveHeld(next: HeldCart<CustomerChoice>[]) {
    if (storageKey) writeHeld(storageKey, next);
  }
  function holdCurrent() {
    const next = holdCart(held, { lines, customer }, new Date(), newClientUuid());
    if (!next) return setNotice(t("pos.held.limit", { n: MAX_HELD }));
    saveHeld(next);
    updateLines(() => []);
    setCustomer(null);
    setNotice(undefined);
    setInfo(t("pos.held.done"));
  }
  function restoreHeld(id: string) {
    const result = takeCart(held, id, { lines, customer }, new Date(), newClientUuid());
    if (!result) return;
    saveHeld(result.list);
    updateLines(() => result.restored.lines);
    setCustomer(result.restored.customer);
    setHeldOpen(false);
  }

  const loyalty: LoyaltyView | null =
    customer && loyaltySettings
      ? { customerId: customer.id, balance: customer.coins, maxRedeemPercent: loyaltySettings.maxRedeemPercent, accrualPercent: loyaltySettings.accrualPercent }
      : null;

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const selected = selectedId ? (byId.get(selectedId) ?? null) : null;
  const categoryName = selected?.categoryId ? (categories.find((c) => c.id === selected.categoryId)?.name ?? null) : null;

  function updateLines(fn: (cur: CartLine[]) => CartLine[]) {
    pendingUuid.current = null;
    setLines(fn);
  }

  // packageId — скан штрихкода упаковки (F1b): в чек идёт упаковка по её цене.
  function add(product: PosProduct, packageId: string | null = null) {
    updateLines((cur) => addToCart(cur, product.id, 1000, packageId));
    setSelectedId(product.id);
    setNotice(undefined);
  }

  // Весовая этикетка (T23): товар по коду на весах, количество с этикетки. Возвращает true, если скан обработан.
  function tryWeighted(code: string): boolean {
    const scan = resolveWeightedScan(code, scaleProfile, products);
    if (scan.kind === "none") return false;
    if (scan.kind === "unknown") {
      setNotice(t("pos.scan.pluUnknown", { plu: scan.plu }));
      return true;
    }
    updateLines((cur) => addToCart(cur, scan.product.id, scan.qtyMilli));
    setSelectedId(scan.product.id);
    setNotice(undefined);
    return true;
  }

  // Сканер штрихкодов работает как клавиатура: код + Enter в поле поиска.
  function onSearchEnter() {
    const code = query.trim();
    if (!code) return;
    const byBarcode = findByBarcode(products, code);
    if (byBarcode) {
      add(byBarcode.product, byBarcode.pkg?.id ?? null);
      setQuery("");
      return;
    }
    if (tryWeighted(code)) {
      setQuery("");
      return;
    }
    const matches = products.filter((p) => matchesQuery(p, code));
    if (matches.length === 1) {
      add(matches[0]);
      setQuery("");
    } else if (matches.length === 0) {
      void reportNotFound(code);
    }
  }

  // Кассовый каталог не содержит товары без цены (B4): если штрихкод есть в каталоге магазина, подсказываем, что нужна цена.
  async function reportNotFound(code: string) {
    let existingName: string | null = null;
    try {
      const res = await fetch(`/api/v1/products?barcode=${encodeURIComponent(code)}`);
      if (res.ok) existingName = ((await res.json()) as { items?: { name: string }[] }).items?.[0]?.name ?? null;
    } catch {
      // нет связи: показываем обычное сообщение
    }
    const msg = t(existingName !== null ? "pos.scan.noPrice" : "pos.scan.notFound", { code });
    setNotice(msg);
    setAddOffer({ code, name: existingName ?? "", msg });
  }

  // Товар заведён на кассе: сразу в чек и в каталог этого экрана.
  function onQuickCreated(product: PosProduct) {
    setAddedProducts((cur) => [...cur.filter((p) => p.id !== product.id), product]);
    add(product);
    setQuick(null);
    setAddOffer(null);
    setQuery("");
    setInfo(t("pos.quick.done", { name: product.name }));
    searchRef.current?.focus();
  }

  // Скан вне поля поиска (курсор на кнопке или на странице): ищем только точное совпадение штрихкода.
  function onScanned(code: string) {
    const found = findByBarcode(products, code);
    if (found) add(found.product, found.pkg?.id ?? null);
    else if (!tryWeighted(code)) void reportNotFound(code);
  }
  // Актуальные значения для слушателя клавиатуры, который подписан один раз.
  const scanRef = useRef({ enabled: false, onScanned });
  useEffect(() => {
    scanRef.current = { enabled: !!shift && !closing && !done && !paying, onScanned };
  });

  async function pay(plan: PaymentPlan) {
    if (!shift || paying || lines.length === 0) return;
    setPaying(true);
    setNotice(undefined);
    setInfo(undefined);
    const clientUuid = pendingUuid.current ?? newClientUuid();
    pendingUuid.current = clientUuid;
    const result = await postSale({
      clientUuid,
      shiftId: shift.id,
      customerId: customer?.id ?? null,
      // Строка упаковки — packageId и цена упаковки; упаковку удалили из каталога — строка не отправляется (её не видно и в корзине).
      items: lines.flatMap((l) => {
        const p = byId.get(l.productId);
        if (!p) return [];
        // Ручная цена (G3): цена строки и признак manualPrice; иначе цена каталога.
        const manual = l.price ? { unitPrice: l.price, manualPrice: true } : null;
        if (!l.packageId) return [{ productId: p.id, qty: qtyToApi(l.qtyMilli), ...(manual ?? { unitPrice: p.salePrice }) }];
        const pkg = p.packages.find((k) => k.id === l.packageId);
        return pkg ? [{ productId: p.id, packageId: pkg.id, qty: qtyToApi(l.qtyMilli), ...(manual ?? { unitPrice: pkg.salePrice }) }] : [];
      }),
      payments: plan.payments,
    });
    setPaying(false);
    if (result.ok) {
      pendingUuid.current = null;
      setCartOpen(false);
      setDone({ receipt: result.receipt, change: plan.change });
      setLines([]);
      setCustomer(null);
      setSaleCount((c) => c + 1);
      router.refresh();
      return;
    }
    if (!result.retryable) pendingUuid.current = null;
    // Чек не создан, clientUuid сохранён: после входа повторная оплата не даст дубля.
    if (result.sessionExpired) return setExpired(true);
    setNotice(t(result.messageKey));
    if (result.refresh) router.refresh();
  }

  // F2 — поиск / сканер.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Сканер (USB/Bluetooth в режиме HID) печатает код как клавиатура: ловим быструю серию символов на всём экране.
  // В полях ввода ничего не трогаем: поиск обрабатывает Enter сам.
  useEffect(() => {
    let state = EMPTY_CAPTURE;
    function onKey(e: KeyboardEvent) {
      if (isEditableTarget(document.activeElement)) {
        state = EMPTY_CAPTURE;
        return;
      }
      const step = feedKey(state, { key: e.key, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey }, e.timeStamp);
      state = step.state;
      if (step.code && scanRef.current.enabled) {
        e.preventDefault();
        scanRef.current.onScanned(step.code);
      } else if (step.code) {
        e.preventDefault();
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="pos-root fixed inset-0 z-50 flex overflow-hidden bg-pos-canvas text-pos-ink">
      <Sidebar storeName={storeName} userName={userName} shift={shift} onCloseShift={() => setClosing(true)} receiptsCount={recentSales.length} onOpenReceipts={() => setReceiptsOpen(true)} />
      <div className="relative flex min-w-0 flex-1 flex-col">
        <Topbar
          query={query}
          onQuery={setQuery}
          onEnter={onSearchEnter}
          inputRef={searchRef}
          onNewProduct={() => setQuick({ code: null, name: "" })}
          userName={userName}
          roleLabel={roleLabel}
        />
        <div className="flex min-h-0 flex-1 gap-4 px-2 pb-2 md:px-4 md:pb-4">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {info && (
              <p role="status" className="flex items-center justify-between gap-3 rounded-xl bg-pos-primary-soft px-4 py-2.5 text-sm font-semibold text-pos-primary">
                {info}
                <button type="button" aria-label="×" onClick={() => setInfo(undefined)} className="shrink-0">
                  <X className="size-4" aria-hidden />
                </button>
              </p>
            )}
            {notice && (
              <p role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-pos-danger-soft px-4 py-2.5 text-sm font-semibold text-pos-danger">
                <span className="min-w-0 flex-1">{notice}</span>
                {addOffer && addOffer.msg === notice && (
                  <button
                    type="button"
                    onClick={() => setQuick({ code: addOffer.code, name: addOffer.name })}
                    className="h-9 shrink-0 rounded-lg bg-pos-danger px-3 text-sm font-bold text-white"
                  >
                    {t("pos.quick.add")}
                  </button>
                )}
                <button type="button" aria-label="×" onClick={() => setNotice(undefined)} className="shrink-0">
                  <X className="size-4" aria-hidden />
                </button>
              </p>
            )}
            <Catalog
              products={products}
              categories={categories}
              query={query}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onAdd={add}
              boosters={boosters}
            />
            <BottomStrip product={selected} categoryName={categoryName} sales={recentSales} onOpenReceipt={setCopy} />
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-pos-primary text-base font-bold text-white shadow-pos-card md:hidden"
            >
              <ShoppingBasket className="size-5" aria-hidden />
              {t("pos.cart.open", { count: lines.length })}
            </button>
          </div>
          <CartPanel
            key={saleCount}
            open={cartOpen}
            onClose={() => setCartOpen(false)}
            lines={lines}
            byId={byId}
            paying={paying}
            onQty={(key, delta, min) => updateLines((cur) => changeQty(cur, key, delta, min))}
            onSetQty={(key, qty) => updateLines((cur) => setQty(cur, key, qty))}
            onRemove={(key) => updateLines((cur) => removeLine(cur, key))}
            onToPiece={(key) => updateLines((cur) => packageToPiece(cur, key))}
            canOverridePrice={canOverridePrice}
            onSetPrice={(key, price) => updateLines((cur) => setLinePrice(cur, key, price))}
            onClear={() => updateLines(() => [])}
            onPay={pay}
            loyalty={loyalty}
            boosters={boosters}
            debt={canDebt && customer ? { customerId: customer.id } : null}
            held={shift ? { count: held.length, max: MAX_HELD, onHold: holdCurrent, onShow: () => setHeldOpen(true) } : null}
            customerSlot={
              customersEnabled && (
                <CustomerPicker
                  customer={customer}
                  disabled={paying}
                  onPayDebt={shift ? () => setDebtPayOpen(true) : undefined}
                  onChange={(c) => {
                    // Состав чека изменился: повтор после сбоя получает новый clientUuid.
                    pendingUuid.current = null;
                    setCustomer(c);
                  }}
                />
              )
            }
          />
        </div>
        {/* Без открытой смены продавать нельзя: рабочая область закрыта окном открытия смены. */}
        {!shift && <OpenShiftDialog registers={registers} onSessionExpired={() => setExpired(true)} />}
        {shift && closing && (
          <CloseShiftDialog
            shift={shift}
            onCancel={() => setClosing(false)}
            onSessionExpired={() => setExpired(true)}
            heldCount={held.length}
            onClosed={() => saveHeld([])}
          />
        )}
        {heldOpen && (
          <HeldCartsDialog
            held={held}
            byId={byId}
            onRestore={restoreHeld}
            onRemove={(id) => saveHeld(removeHeld(held, id))}
            onClose={() => setHeldOpen(false)}
          />
        )}
        {expired && (
          <SessionExpiredDialog
            userId={userId}
            userName={userName}
            onRestored={() => {
              setExpired(false);
              setInfo(t("pos.session.restored"));
              router.refresh();
            }}
          />
        )}
        {quick && <QuickProductDialog code={quick.code} initialName={quick.name} onCreated={onQuickCreated} onClose={() => setQuick(null)} />}
        {debtPayOpen && shift && customer && (
          <DebtPayDialog
            customer={customer}
            shiftId={shift.id}
            onClose={() => setDebtPayOpen(false)}
            onSessionExpired={() => {
              setDebtPayOpen(false);
              setExpired(true);
            }}
            onDone={(balance) => {
              setDebtPayOpen(false);
              setCustomer((c) => (c && c.id === customer.id ? { ...c, debt: balance } : c));
              setInfo(t("pos.debt.done", { n: money(BigInt(balance.split(".")[0])) }));
              router.refresh();
            }}
          />
        )}
        {receiptsOpen && <ShiftReceiptsDialog sales={recentSales} onOpen={setCopy} onClose={() => setReceiptsOpen(false)} />}
        {copy && <ReceiptDialog receipt={copy} change={BigInt(0)} storeName={storeName} copy directPrint={directPrint} contactPhone={receiptPhone} onClose={() => setCopy(null)} />}
        {done && <ReceiptDialog receipt={done.receipt} change={done.change} storeName={storeName} directPrint={directPrint} contactPhone={receiptPhone} onClose={() => setDone(null)} />}
      </div>
    </div>
  );
}
