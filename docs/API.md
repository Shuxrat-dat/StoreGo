# API.md — контракты API (черновик)

Базовый путь: `/api/v1`. Формат: JSON. Все ответы об ошибках: `{ "error": { "code": "STRING", "message": "..." } }`.
Аутентификация: серверная сессия (cookie). Каждый запрос выполняется в контексте tenant из сессии; `tenant_id` НИКОГДА не принимается из тела запроса.
Деньги и количества передаются строками (`"12500.00"`, `"0.350"`), чтобы не терять точность.

Коды ошибок: `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `NOT_FOUND` 404 · `VALIDATION_ERROR` 422 · `CONFLICT` 409 · `RATE_LIMITED` 429 (вход заблокирован на 15 минут после 5 неудачных попыток).

## Auth
| Метод | Путь | Описание |
|---|---|---|
| POST | /auth/register | Создать tenant и владельца |
| POST | /auth/login | Вход |
| POST | /auth/logout | Выход |
| GET | /auth/me | Текущий пользователь и права |

## Пользователи (Владелец; Админ — только кассиры/кладовщики)
GET/POST /users · PATCH /users/:id · DELETE /users/:id (деактивация)

## Каталог
| Метод | Путь | Роли |
|---|---|---|
| GET/POST | /categories, /units | OWNER, ADMIN |
| GET | /products?search=&barcode=&page= | все (закупочная цена скрыта для CASHIER) |
| POST/PATCH | /products, /products/:id | OWNER, ADMIN |
| POST | /products/:id/barcodes | OWNER, ADMIN |
| DELETE, POST | /products/:id, /products/:id/restore | OWNER, ADMIN — удаление товара (G2, D90): без истории — полностью (`{productId, result: "deleted"}`), с продажами, приходами, движениями или ускорителями — в архив с остатком (`result: "archived"`); `restore` возвращает из архива, ответ — карточка. Список `GET /products` по умолчанию без архивных, `?archived=true` — только архивные; у товара поле `archivedAt`. Приход и PATCH архивного товара — 422 `PRODUCT_ARCHIVED` |
| PATCH | /users/:id/price-permission | OWNER — разрешение кассиру менять цену в чеке (G3): `{allowed}` → `{userId, priceOverrideAllowed}`; не кассир — 422 |
| PATCH | /users/:id/debt-permission | OWNER — разрешение кассиру продавать в долг (H1): `{allowed}` → `{userId, debtAllowed}`; не кассир — 422 |
| DELETE | /products/:id/barcodes/:code | OWNER, ADMIN — удаление штрихкода товара (G1); штрихкод упаковки или чужого товара — 404; запись в журнал `product.barcode.delete` |
| POST, PATCH/DELETE | /products/:id/packages, /products/:id/packages/:packageId | OWNER, ADMIN — упаковки товара (F1, D88): `{name, qty, salePrice, barcodes[]}` (в PATCH любые поля, `barcodes` — список целиком); ответ — карточка товара. Ошибки 422 `details.reason`: `PACKAGE_QTY` (количество ≤ 1 или дробное у штучной единицы), `PACKAGE_WEIGHED`; 409 — штрихкод другого товара |
| — | поля `salePriceAuto`, `packages` в карточке товара | `salePriceAuto: true` в PATCH /products/:id — цена штуки от самой маленькой упаковки (цена / количество, вверх до целого сума); ручная `salePrice` выключает расчёт. 422 `PRICE_AUTO_NO_PACKAGE`, `PRICE_AUTO_CONFLICT`. `barcodes` товара — без штрихкодов упаковок; `?barcode=` ищет только штрихкоды товара |
| — | поле `minStock` в POST и PATCH /products | Минимальный остаток (по умолчанию `"0"` — не контролировать); для штучных единиц только целое |
| POST | /products/import | OWNER, ADMIN — multipart CSV/XLSX; колонки: `name`, `price` (обязательные), `unit`, `barcode`, `category`, `weighed`, `min_stock` (минимальный остаток, до 3 знаков; пусто — не менять, у нового 0; для штучных только целое); ответ: `{created, updated, errors:[{row, code, message}]}` |
| GET | /products/by-barcode/:code | все — для кассы; разбирает весовой код |
| PUT/DELETE | /products/:id/image | OWNER, ADMIN — фото товара (T28): multipart, поле `file`, JPG/PNG/WebP до 5 МБ; ответ `{productId, imageUrl, width, height, byteSize}`; ошибки `422` с `details.reason`: `too_large`, `type`, `heic`, `unreadable`, `empty` |
| GET | /product-images/:imageId | все после входа — байты фото (WebP 800 px), кэш браузера долгий: при замене новый адрес |

## Закупки и склад
| Метод | Путь | Описание |
|---|---|---|
| GET/POST | /suppliers | OWNER, ADMIN, STOREKEEPER |
| POST | /purchases | Тело: `{supplierId, date, items:[{productId, qty, unitCost}]}`. Создаёт приход, движения, обновляет остаток и avg_cost |
| GET | /purchases, /purchases/:id | |
| GET | /stock?search=&negative=true | Остатки |
| GET | /stock/movements?productId= | История движений (OWNER, ADMIN, STOREKEEPER) |
| POST | /stock/recalc | Пересчёт остатков магазина из журнала движений → `{fixed}` |
| GET | /stock/low | Товары, у которых остаток не больше минимального (`minStock` > 0): `{items:[{productId,name,unitCode,qty,minStock}], total}`, сначала с большей нехваткой (OWNER, ADMIN, STOREKEEPER). Закупочных цен нет |

## Смены
| GET | /registers | Кассы магазина пользователя (OWNER, ADMIN, CASHIER): `{id, name, busy}`, где `busy` — `null` или `{cashierName, openedAt, mine}` (касса занята открытой сменой) |
| POST | /shifts/open | `{registerId, openingCash}`; отказ 409 `CONFLICT` с `error.details.reason`: `REGISTER_BUSY` (+ `registerName`, `cashierName`, `openedAt`), `OWN_SHIFT_OPEN` (+ `registerName`, `openedAt`) или `RETRY` |
| POST | /shifts/:id/close | `{countedCash}` → ответ с ожидаемой суммой и расхождением |
| GET | /shifts/current | Текущая смена кассира |

## Продажи
POST /sales — необязательное поле `customerId` (K1): клиент чека; нужны право `customers.use` и тариф BUSINESS+, клиент чужого магазина — 404. Оплата `COINS` (K2a): монеты клиента, 1 монета = 1 сум, целое число, не больше одной строки, только с `customerId`; ошибки `422` с `details.reason`: `COINS_INVALID`, `COINS_LIMIT` (больше доли чека, `max`), `COINS_BALANCE` (больше баланса, `balance`). В ответе чека: `customer {id,name}` и `loyalty {redeemed, accrued, welcome, balance}` (null без клиента). Тело:
```json
{
  "clientUuid": "uuid-v4, создан на кассе",
  "shiftId": "uuid",
  "items": [{ "productId": "uuid", "qty": "0.350", "unitPrice": "42000.00" }],
  "payments": [{ "method": "CASH", "amount": "14700.00" }]
}
```
Ответ 201: чек `{id, number, total, items[], payments[], fiscalStatus: "NOT_FISCAL", negativeStock: [productId]}` (`negativeStock` — товары, у которых после продажи остаток стал отрицательным).
`unitPrice` сверяется с текущей ценой товара: при расхождении `VALIDATION_ERROR` «Price has changed». Сумма строки округляется до целого сума. `qty` для штучного товара — целое. Повтор `clientUuid` другим пользователем — `CONFLICT`.

Упаковка (F1b, D89): у позиции необязательный `packageId` — тогда `qty` — целое число упаковок, `unitPrice` — цена упаковки; упаковка чужого товара — 404. В чеке и возвратах у позиции `packageId`, `packageName`, `unitQty` (базовых единиц в упаковке; у штуки `null`, `null`, `"1.000"`). Склад списывает и возвращает `qty × unitQty`; возврат упаковки — только целыми упаковками.

Ручная цена (G3, D90): у позиции необязательный `manualPrice: true` — тогда `unitPrice` — цена, введённая на кассе (больше нуля, иначе 422 `PRICE_INVALID`), сверка с каталогом не делается; нужно право `sales.priceOverride` (владелец, администратор; кассир — с разрешением владельца), иначе 403. В чеке у позиции `catalogPrice` — каталожная цена, если она отличалась; каждая такая строка пишется в журнал `sale.price_override` и шлёт уведомление `manual_price`.
Повторный запрос с тем же `clientUuid` возвращает 200 с уже созданным чеком (идемпотентность).
Ошибки: `VALIDATION_ERROR` (сумма платежей ≠ итогу, закрытая смена), `FORBIDDEN`.
Остаток НЕ блокирует продажу.
GET /sales, GET /sales/:id
POST /sales/:id/print — печать чека на принтер напрямую (ESC/POS), тело `{width: "58"|"80", locale, copy?, change?}`; нужны права на продажи и доступ к чеку. Ответ 200 `{ok: true, drawerOpened}`. Ящик открывается только при `PRINTER_DRAWER=on`, наличной оплате и не для копии. Ошибка 409 `CONFLICT` с `details.reason`: `PRINTER_OFF` (выключено, касса печатает через браузер) или `PRINTER_FAILED` (`kind`: `CONNECT|TIMEOUT|SPOOLER`, `detail`).
GET /printer — состояние (режим, адрес, кодировка, ящик, ошибка настроек); POST /printer/test `{width, locale}` — тестовая печать; POST /printer/drawer — открыть ящик. Только `printer.manage` (OWNER, ADMIN).

### Возврат (T12b)
`POST /sales/:id/refunds` — тело:
```json
{
  "clientUuid": "uuid-v4",
  "shiftId": "uuid текущей открытой смены того, кто возвращает",
  "reason": "3–200 символов",
  "items": [{ "saleItemId": "uuid позиции чека", "qty": "1.000" }],
  "payments": [{ "method": "CASH", "amount": "5000.00" }]
}
```
Ответ 201: документ возврата `{id, number, saleId, shiftId, total, reason, items[], payments[{method, amount, manual}], fiscalStatus: "NOT_FISCAL"}`; повтор с тем же `clientUuid` — 200 с тем же документом, чужой `clientUuid` или другой чек — 409.
Права: `sales.refund` (владелец, администратор; кассир только с разрешением владельца) — иначе 403. Ошибки 422: смена закрыта или чужая, количество больше проданного/возвращённого, дробное для штучного, сумма оплат ≠ итогу или больше оплаченного этим способом. 404 — чек не найден. Платёж `CARD` помечен `manual: true`: возврат на карту выполняется вне системы.
`GET /sales/:id/refunds` — `{saleId, items[{saleItemId, productId, name, qty, refundedQty, remainingQty}], refunds[]}`; права как у чека (`revenue.view`).
`PATCH /users/:id/refund-permission` — `{ "allowed": true|false }`, только владелец, только для кассира своего магазина.
### Клиенты (K1, тариф BUSINESS и выше)
На тарифе без функции — `403` с `details: {reason: "PLAN_FEATURE", requiredPlan: "BUSINESS"}`. Телефон приводится к `+998XXXXXXXXX` (можно 9 цифр, пробелы, скобки).
`GET /customers?view=pos&q=` — касса (OWNER, ADMIN, CASHIER): `{items: [{id, name, phone}]}`, до 20 строк, поиск по имени или цифрам телефона.
`GET /customers?q=&page=&limit=` — кабинет (OWNER, ADMIN): `{total, page, limit, items: [{id, name, phone, createdAt, salesCount, spent, lastPurchaseAt}]}`; `spent` — чеки минус возвраты.
`POST /customers` — `{name, phone}` → 201 `{id, name, phone}` (OWNER, ADMIN, CASHIER). Телефон уже есть — `409`, `details: {reason: "PHONE_TAKEN", customer: {id, name, phone}}`.
`GET /customers/:id` — карточка (OWNER, ADMIN): данные, итоги, `sales` (последние 50 чеков с суммой возврата), `favorites` (до 5 товаров: в скольких чеках куплены, количество).
`PATCH /customers/:id` — `{name?, phone?}` (OWNER, ADMIN). Удаления нет: на клиентов ссылаются чеки.

### Монеты клиентов (K2a, тариф BUSINESS и выше)
Монета = 1 сум. Начисляется процент с суммы чека, оплаченной деньгами (не монетами), вниз до целого; тратится частью чека (способ оплаты `COINS`); не сгорает.
`GET /loyalty/settings` — `{accrualPercent, maxRedeemPercent, welcomeCoins}` (OWNER, ADMIN, CASHIER). `PUT /loyalty/settings` — те же три поля целиком, только OWNER; проценты 0–100 с двумя знаками, `welcomeCoins` 0–10 000 000; 0 — выключено, пока владелец не настроил, монет нет.
`POST /customers/:id/coins` — `{amount: целое со знаком, note: причина 3–200}`, только OWNER; баланс не уходит ниже 0; ответ `{customerId, balance}`.
Клиент везде отдаётся с `coins` (баланс); карточка `GET /customers/:id` — ещё `coinHistory` (последние 50 записей журнала: `type`, `amount`, `saleId`, `note`, `createdAt`).
Приветственные монеты — один раз, при первой покупке клиента, оплаченной деньгами (не при заведении в базу).
**Ускорители (K2b):** множитель начисления на выбранные товары в датах с … по … включительно (Ташкент). У строки с товаром-ускорителем процент магазина умножается на множитель; два ускорителя на товар не складываются, берётся выгоднейший; часть чека монетами уменьшает начисление пропорционально по всем строкам; приветственные не меняются. В истории монет у начисления пометка «×2 Название».
`GET /loyalty/boosters` — действующие сегодня (OWNER, ADMIN, CASHIER; для кассы). `GET /loyalty/boosters?all=1` — все со статусом `ACTIVE|SCHEDULED|EXPIRED|OFF` (OWNER, ADMIN): `{items: [{id, title, multiplier, startsOn, endsOn, isActive, status, products: [{id, name}]}]}`.
`POST /loyalty/boosters` — `{title, multiplier 1.1–10 (один знак), startsOn, endsOn (YYYY-MM-DD), productIds (1–200, без повторов, товары своего магазина), isActive = true}` → 201; только OWNER. `PATCH /loyalty/boosters/:id` — любые из тех же полей; только OWNER. Удаления нет: ускоритель выключают (`isActive: false`) или он истекает по дате.
Возврат (`POST /sales/:id/refunds`): потраченные в чеке монеты возвращаются клиенту пропорционально возврату, поэтому `payments` (только `CASH`/`CARD`) должны давать сумму возврата минус эта доля; иначе `422`, `details: {reason: "PAYMENTS_MISMATCH", coinsBack}`. Если возврат целиком покрыт монетами, `payments` пустой. Начисленные за чек монеты снимаются пропорционально (не больше баланса). Ответ содержит `loyalty {returned, reversed, balance}` (null без клиента; при повторе поля нет). Приветственные при возврате не снимаются.

### Ревизия (H2, D93; OWNER, ADMIN, STOREKEEPER; провести и отменить — OWNER, ADMIN)
`GET /stocktakes` — последние 50 ревизий магазина: `{items: [{id, number, status: DRAFT|POSTED|CANCELLED, category {id, name}|null, createdAt, createdBy, closedAt, closedBy, lines, shortageCost?, surplusCost?}]}` (суммы — при праве `cost.view`).
`POST /stocktakes` — `{categoryId?}` (пусто — весь магазин) → 201 `{id, number}`; уже есть открытая — `409`, `details: {reason: "STOCKTAKE_OPEN", stocktakeId, number}`.
`GET /stocktakes/:id` — `{id, number, status, category, createdAt, createdBy, closedAt, closedBy, notCounted (у черновика — сколько товаров в охвате не посчитано), items: [{productId, name, unitCode, allowsFraction, bookQty, countedQty, diff, countedAt, countedBy, diffCost?}], shortageCost?, surplusCost?}`; у черновика суммы — оценка по текущей средней себестоимости.
`PUT /stocktakes/:id/items` — `{productId, countedQty}`: запоминается учётный остаток в момент подсчёта (`bookQty`); повторный подсчёт заменяет строку. Товар не из категории ревизии — `422 STOCKTAKE_SCOPE`; дробное для штучного — 422; закрытая ревизия — `409 STOCKTAKE_CLOSED`. `DELETE /stocktakes/:id/items/:productId` — убрать строку черновика.
`POST /stocktakes/:id/post` — провести: остаток каждого посчитанного товара меняется на `countedQty − bookQty` (движение `ADJUST`, `refType: "stocktake"`, по средней себестоимости), непосчитанные не меняются; ответ `{id, status: "POSTED", number, lines, shortageLines, surplusLines, shortageCost, surplusCost}`; пустая — `422 STOCKTAKE_EMPTY`; уведомление «итог ревизии». `POST /stocktakes/:id/cancel` — отменить черновик (остатки не меняются).

### Долг перед поставщиками (H4, D95)
`POST /purchases` — ещё `debtAmount?` (неоплаченная часть, не больше суммы прихода; нужен `supplierId`, иначе `422 PURCHASE_DEBT_NO_SUPPLIER`; больше суммы — `422 PURCHASE_DEBT_TOO_BIG`) и `dueDate?` (YYYY-MM-DD, только при долге). В ответе и в `GET /purchases` — `debtAmount`, `dueDate`.
`GET /suppliers/debts` (OWNER, ADMIN) — `{today, totalDebt, items: [{supplierId, name, balance, dueNow, overdue, nextDueDate}]}`: просроченные сверху; `dueNow` — сколько к оплате по сроку на сегодня.
`GET /suppliers/:id/debt` (OWNER, ADMIN) — `{supplier, today, balance, purchases: [{purchaseId, number, date, dueDate, debt, remaining, overdue}], payments: [{id, amount, source, note, createdAt, createdBy}]}`; оплаты гасят сначала старые приходы.
`POST /suppliers/:id/payments` (OWNER, ADMIN) — `{clientUuid, amount, source: CASH_REGISTER|OUTSIDE, shiftId? (для CASH_REGISTER — своя открытая смена), note?}` → 201 `{id, amount, source, createdAt, balance}`; повтор — 200; больше долга — `422 SUPPLIER_OVERPAY` с `balance`. Оплаты из кассы уменьшают `expectedCash` при закрытии смены. Журнал `supplier.payment`. Утренняя сводка владельцу и администратору — блок «Оплатить поставщикам» (срок сегодня и просроченные).

### Списание (H3, D94; OWNER, ADMIN, STOREKEEPER)
`GET /write-offs` — последние 50 списаний магазина: `{items: [{id, number, productId, name, unitCode, qty, reason, note, createdAt, createdBy, unitCost?, totalCost?}]}` (суммы — при праве `cost.view`).
`POST /write-offs` — `{clientUuid, productId, qty > 0, reason: EXPIRED|DAMAGED|OWN_USE|THEFT|OTHER, note?}` → 201 документ; повтор `clientUuid` — 200 с тем же списанием, чужой — 409. Для `THEFT` и `OTHER` нужен `note` (от 3 символов), иначе 422; дробное для штучного — 422; архивный или чужой товар — 404. Остаток уменьшается движением `WRITE_OFF` (`refType: "write_off"`) по средней себестоимости; журнал `stock.write_off`; уведомление `write_off` владельцу и администратору.
Отчёт `GET /reports/summary` (тем, кто видит прибыль) — ещё `losses` (списания + недостача − излишек ревизий за период, по себестоимости) и `netProfit` (= `profit − losses`).

### Насия — долг клиента (H1, D91, тариф BUSINESS и выше)
`POST /sales` — оплата `DEBT` (не больше одной строки, всего оплат до 4): часть чека или весь чек в долг; нужен `customerId` (иначе `422 DEBT_NO_CUSTOMER`) и право `sales.debt` (кассиру — разрешение владельца, иначе 403). Лимита нет. В ответе `debt: {balance}` — остаток долга клиента после чека (null без долга). Монеты начисляются только на часть, оплаченную деньгами.
Клиент везде отдаётся с `debt` — остаток долга (`"0.00"`, если долга нет).
`POST /customers/:id/debt-payments` — погашение на кассе (OWNER, ADMIN, CASHIER) в своей открытой смене: `{clientUuid, shiftId, method: CASH|CARD, amount}` → 201 `{id, customerId, shiftId, clientUuid, method, amount, createdAt, balance}`; повтор того же `clientUuid` — 200 с тем же погашением, чужой — 409. Больше остатка долга — `422`, `details: {reason: "DEBT_OVERPAY", balance}`. Наличные погашения входят в `expectedCash` при закрытии смены. Журнал действий `debt.payment`.
`GET /customers/:id/debt` — история долга (OWNER, ADMIN): `{customerId, balance, items: [{id, type: SALE|PAYMENT|REFUND, amount (со знаком), createdAt, sale {id, number}|null, refund {id, number}|null, method: CASH|CARD|null}]}`, новые сверху, до 100 строк.
`GET /customers/debtors?page=&limit=` — должники (OWNER, ADMIN): `{total, page, limit, totalDebt, items: [{id, name, phone, debt, lastDebtAt}]}`, крупный долг сверху.
Возврат по чеку в долг: возврат сначала уменьшает долг клиента — не больше долговой части чека и текущего долга (строка `DEBT` в `payments` документа возврата); `payments` должны давать сумму возврата минус монеты и минус эту долю, иначе `422 PAYMENTS_MISMATCH` с `coinsBack` и `debtBack`. Если долг уже погашен, эта часть выплачивается наличными (предел `CASH` увеличен на погашенную часть чека). `GET /sales/:id/refunds` отдаёт `customerDebt` — текущий долг клиента, если чек был в долг (иначе `null`): касса считает ту же долю заранее.

### Оборудование: чековый принтер (E1, все тарифы; OWNER, ADMIN)
`GET /printer` — `{source: "db"|"env", saved, mode, target, codepage, drawer, problem}`: `source` — откуда настройки (db — раздел «Оборудование», env — файл `.env`), `saved` — сохранённые настройки для формы или null.
`PUT /printer` — `{mode: off|windows|network, name?, host?, port?, codepage?: 866|1251, drawer?}`: сохраняет настройки магазина (важнее `.env`) и возвращает состояние; неверные значения — `422`, `details: {reason: "PRINTER_SETTINGS", problem}`. `DELETE /printer` — сбросить: снова работает `.env`.
`GET /printer/devices` — `{supported, items, error?}`: принтеры, установленные в Windows на компьютере, где работает программа (не Windows: `supported: false`, имя вводится вручную). Проверка печати: `POST /printer/test`, `POST /printer/drawer` (без изменений), они используют сохранённые настройки.

### Тариф (T7b)
Тариф магазина — `tenants.plan` (`START|BUSINESS|PRO`, по умолчанию START). Лимит активных сотрудников с владельцем (START 2, BUSINESS 5, PRO без лимита): `POST /users` и включение отключённого сотрудника при полном лимите — `409`, `details: {reason: "PLAN_LIMIT", limit: "staff", max, plan}`. Самого API смены тарифа нет: её делает поставщик программы.

### Сотрудники (T7a)
`GET /users` — сотрудники магазина `{items: [{id, login, fullName, role, isActive, refundAllowed, self, manageable}]}`; владелец видит всех, администратор — только кассиров и кладовщиков. Права: `users.manage`, иначе 403. Хэшей паролей в ответах нет.
`POST /users` — `{fullName, login, password, role: ADMIN|CASHIER|STOREKEEPER}` → 201. Логин нормализуется (email или телефон +998…), пароль от 8 символов (argon2id). Владелец создаёт все три роли, администратор — только кассира и кладовщика (иначе 403). Занятый логин (в том числе в другом магазине) — 409. Роль владельца создать нельзя (422).
`PATCH /users/:id` — любые из `{fullName, role, isActive, password}`. Роль меняет только владелец. Себя и владельца изменить нельзя (403), чужой магазин — 404. Отключение и смена пароля закрывают сессии сотрудника.
`DELETE /users/:id` — деактивация (то же, что `isActive: false`): сотрудник не входит, история остаётся.
`GET /users/refund-permissions` — `{items: [{userId, fullName, login, refundAllowed}]}`: активные кассиры магазина владельца; остальным ролям 403.

## Заявки с лендинга (публичный приём, этап 2)
POST /leads — вызывает только сервер лендинга. Заголовки: `x-lead-api-key` (= `LEADS_API_KEY`), `x-client-ip` (IP посетителя). Сессия не нужна.
Тело: `{ name, phone, storeName, city, productsRange: "small|medium|large|opening", comment?, intent: "demo|callback", plan?: "start|business|pro" }`. Телефон приводится к `+998XXXXXXXXX`; лишние поля игнорируются.
Ответ 201 `{ "ok": true }` — всегда, и для новой заявки, и для повтора открытой заявки с тем же телефоном (дубль не создаётся, наличие чужой заявки не раскрывается).
Ошибки: `UNAUTHENTICATED` 401 (нет или неверный ключ), `VALIDATION_ERROR` 422, `RATE_LIMITED` 429 (не более 5 новых заявок в час с одного IP), `INTERNAL` 500 (ключ на сервере не задан — приём выключен).
Чтение заявок и смена статусов — будущая админка продукта (в этом этапе нет).

## Уведомления в Telegram (умный склад, этап Б)
Ежедневный отчёт магазину приходит после первого успешного закрытия смены за день (дата по открытию смены, Asia/Tashkent): владельцу и администраторам с подключённым Telegram — продажи, выручка, наличные, карта и список «мало»; кладовщику с разрешением владельца — только «мало». Закупочных цен и прибыли нет. Отправляет рабочий процесс `npm run notify:worker`.
| Метод | Путь | Описание |
|---|---|---|
| GET | /notifications | Настроен ли Telegram, мой статус; получатели (OWNER, ADMIN) без `chat_id`. Кассир и кладовщик без разрешения — 403 |
| POST | /notifications/telegram/link | Ссылка на бота с одноразовым кодом (48 часов): `{url, expiresAt}` |
| DELETE | /notifications/telegram/link | Отвязать свой Telegram |
| PATCH | /notifications/recipients/:userId | `{enabled?}` — разрешение (только OWNER, для ADMIN и STOREKEEPER); `{locale?}` — язык своих сообщений (`ru`, `uz-Latn`); `{settings?}` — настройки своих отчётов `{types?, mode?, minutes?, weeklyDay?}` (блоки `sales|payments|refunds|low_stock`, режим `DAILY|WEEKLY|SHIFT_CLOSE`, время в минутах от полуночи по Ташкенту с шагом 5, день недели 1–7); только для себя, чужие — 403; кладовщику доступен только `low_stock` |
| POST | /notifications/test | Тестовое сообщение в свой Telegram |
| GET | /notifications/outbox | История отправок магазина: статусы, попытки, ошибки (OWNER, ADMIN), без текста отчётов |
| POST | /notifications/outbox/:id/retry | Повторить сообщение со статусом `FAILED` (OWNER, ADMIN) |
| POST | /internal/notifications/dispatch | Один цикл отправки для внешнего планировщика; заголовок `x-notify-key` = `NOTIFY_CRON_KEY` (без ключа в `.env` выключен) |
Статусы сообщения: `PENDING` (в очереди), `SENDING`, `SENT`, `FAILED` (после 8 попыток или постоянной ошибки), `CANCELLED` (получатель изменился или нечего отправлять). Повторы через 1, 5, 15 минут, 1, 3, 6, 12 часов. Telegram не настроен (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`) — ссылка и тест отвечают `INTERNAL` 500, уведомления не отправляются.

## Админка продукта (этап 3)
Отдельная личность: администратор продукта, не пользователь магазина. Cookie `admin_session` (HttpOnly, SameSite=Strict), сессия 8 часов без продления. Изменяющие запросы (POST, PATCH) требуют заголовок `Origin` того же хоста, иначе `FORBIDDEN` 403. Регистрации через API нет: первого администратора создаёт команда `npm run admin:create` на сервере.
| Метод | Путь | Описание |
|---|---|---|
| POST | /admin/auth/login | `{login, password}` → `{admin:{id,login,fullName}}` + cookie. Неверные данные — `UNAUTHENTICATED` (одинаково для логина и пароля), 5 неудач — `RATE_LIMITED` 15 минут |
| POST | /admin/auth/logout | Гасит сессию |
| GET | /admin/auth/me | Текущий администратор |
| GET | /admin/leads?status=&q=&page= | Заявки (по 20, новые сверху): `{items, total, page, pageSize, counts}`; `q` — подстрока имени, телефона, магазина или города |
| PATCH | /admin/leads/:id | `{status?, note?}` — статус и/или заметка (до 2000). Вручную: NEW↔IN_PROGRESS, NEW или IN_PROGRESS → REJECTED, REJECTED → NEW; CONNECTED вручную нельзя (422); недопустимый переход или занятый телефон — `CONFLICT` 409 |
| GET | /admin/catalog?status=&q=&page= | Список справочника (по 50): `{items, total, page, pageSize, counts}`; `q` — штрихкод, название или категория |
| GET | /admin/catalog/categories | Существующие категории справочника с числом записей: `{items:[{category, total}]}` (для подсказок быстрого ввода) |
| POST | /admin/catalog | `{barcode, name, category?, unitCode?, status?}`; занятый штрихкод — 409 `BARCODE_TAKEN` |
| PATCH | /admin/catalog/:id | Любые из полей выше; пустая правка — 422 |
| DELETE | /admin/catalog/:id | Удалить запись |
| GET · PUT · DELETE | /admin/catalog/:id/image | Фото записи (PUT — multipart, поле `file`, до 5 МБ; сжимается до 800 px WebP) |
| POST | /admin/catalog/import | multipart `file` (.csv, .xlsx): колонки barcode, name; category, unit по желанию. Ответ `{total, created, updated, errors:[{row, message}]}` |
Для магазина: `GET /catalog/lookup?barcode=` → `{found, item?:{id, barcode, name, categoryName, unitCode, hasImage}, unitId, categoryId}` (только одобренные записи; права `catalog.edit` или `stock.manage`); `POST /products/:id/image/from-catalog` `{catalogId}` → копия фото в товар (право `catalog.edit`).
`POST /catalog/suggest` `{productId, barcode}` → `{result: CREATED | EXISTS | LIMIT}`: предложить товар магазина в общий справочник (право `catalog.edit`); название, категория и единица берутся из товара, штрихкод должен быть среди штрихкодов этого товара (иначе 404). CREATED — запись на проверке у администратора; EXISTS — штрихкод уже есть в справочнике; LIMIT — у магазина уже 50 предложений на проверке.
Готовая база (B4, право `catalog.edit`): `GET /catalog/base` → `{available}` (одобренных записей в справочнике); `POST /catalog/base` → `{added, skippedExisting, skippedUnit, total, truncated}`: добавляет в каталог магазина товары с ценой 0 (цену задаёт владелец), существующие штрихкоды пропускает; второй одновременный запрос → 409 `CONFLICT` (`reason: IMPORT_RUNNING`). `GET /products?noPrice=true` — только товары без цены. `POST /sales` с товаром без цены → 422 `VALIDATION_ERROR` (`reason: PRICE_NOT_SET`, `productId`); кассовый каталог (`getPosCatalog`) такие товары не содержит.
Формат весовой этикетки (T23, право `printer.manage`): `GET /equipment/scale` → `{profile | null}` (профиль: `prefix, length, pluStart, pluLength, valueStart, valueLength, valueKind weight|price, divisor, checkDigit`); `PUT /equipment/scale` `{profile, samples:[{code, value}]}` (не меньше 2 образцов) → `{profile}`; профиль, не разбирающий образец, отклоняется: 422 `VALIDATION_ERROR` (`reason: SCALE_SAMPLE_MISMATCH`); `DELETE /equipment/scale` → `{profile: null}`.
Код товара на весах (T23): у товаров (`POST/PATCH /products`, ответы) поле `plu` — строка 1–8 цифр без ведущих нулей или null; задаётся только у весового товара; занятый код в организации → 409 `CONFLICT` (`reason: PLU_TAKEN`), у штучного товара → 422 `VALIDATION_ERROR` (`reason: PLU_NEEDS_WEIGHED`). Кассовый каталог (`getPosCatalog`) отдаёт у товаров `plu` и общий `scaleProfile` (формат этикетки магазина или null).
| GET | /admin/tenants?q=&page= | Организации (по 25): `{items:[{id, name, plan, status, storeName, ownerLogin, ownerName, staffCount, registerCount, createdAt}], total, page, pageSize}`; `q` — название, магазин или логин владельца |
| PATCH | /admin/tenants/:id | `{plan: START \| BUSINESS \| PRO}` → `{id, name, plan, previousPlan}`; неверный тариф 422, нет организации 404; смена пишется в журнал |
Страницы: `/admin/login`, `/admin/leads`, `/admin/catalog`, `/admin/tenants` (ru и uz-Latn). Все изменения пишутся в журнал `platform_audit`.

## Отчёты (OWNER, ADMIN; прибыль — по настройке)
Период `from`, `to` — дни `YYYY-MM-DD` по Ташкенту, включительно; не указан — последние 7 дней по сегодня; начало позже конца, неверная дата или больше 366 дней — 422. Кассир и кладовщик — 403. Выручка = продажи минус возвраты; себестоимость берётся из чека. Поля `cost`, `profit` (и `costUnknown`, `unknownCostLines`) отдаются владельцу и администратору с включённой настройкой; иначе их в ответе нет, `canSeeProfit` = false.
GET /reports/summary?from=&to= → `{range: {from, to, days}, canSeeProfit, revenue, salesCount, refundsCount, refundsTotal, cost?, profit?, unknownCostLines?}` (`unknownCostLines` — позиций в проданном, где себестоимость не указана, прибыль по ним завышена)
GET /reports/daily?from=&to= → `{range, canSeeProfit, items: [{day, salesCount, revenue, cost?, profit?}]}` (новые сверху, дни без продаж и возвратов не выводятся)
GET /reports/products?from=&to=&sort=revenue|profit|qty&limit= → `{range, canSeeProfit, sort, items: [{productId, name, unitCode, qty, revenue, cost?, profit?, costUnknown?}]}` (limit 1–500, по умолчанию 100; `sort=profit` без права на прибыль заменяется на `revenue`; полностью возвращённые товары не выводятся)
GET · PUT /reports/profit-settings (только OWNER) `{adminProfitEnabled: boolean}` — видит ли администратор себестоимость и прибыль (по умолчанию нет, D19, D80)
Страница: `/app/reports` (ru и uz-Latn).

## Аудит
GET /audit?userId=&action=&from=&to=&before=&limit= (OWNER, ADMIN — просмотр; кассир и кладовщик 403) → `{items: [{id, action, entity, entityId, details, createdAt, user: {id, fullName, login, role}}], nextBefore}`. `from` и `to` — дни `YYYY-MM-DD` по Ташкенту, включительно; `before` — `nextBefore` предыдущей страницы; `limit` 1–200 (по умолчанию 50); новые записи сверху. Неверный фильтр или `action` не из списка — 422. Действия: `auth.login`, `product.price`, `purchase.create`, `shift.open`, `shift.close`, `sale.create`, `refund.create`, `receipt.copy`. Запись создают сами операции в своей транзакции; записать или изменить запись через API нельзя. Страница: `/app/audit` (ru и uz-Latn).
