# DATABASE.md — модель данных (черновик, согласовать перед schema.prisma)

Все таблицы данных магазина имеют `tenant_id` (кроме `Tenant`). Все `id` — UUID. Есть `created_at`, `updated_at`.

## ER-диаграмма
```mermaid
erDiagram
  Tenant ||--o{ Store : has
  Tenant ||--o{ User : has
  Tenant ||--o{ Product : has
  Tenant ||--o{ Supplier : has
  Store ||--o{ Register : has
  Store ||--o{ StockBalance : has
  User ||--o{ Shift : opens
  Register ||--o{ Shift : has
  Shift ||--o{ Sale : contains
  Sale ||--|{ SaleItem : has
  Sale ||--|{ Payment : has
  Product ||--o{ Barcode : has
  Product }o--|| Category : in
  Product }o--|| Unit : measured_in
  Product ||--o{ SaleItem : sold_as
  Supplier ||--o{ Purchase : supplies
  Purchase ||--|{ PurchaseItem : has
  Product ||--o{ PurchaseItem : received_as
  Product ||--o{ StockMovement : moves
  Store ||--o{ StockMovement : in
  User ||--o{ AuditLog : acts
```

## Сущности
| Таблица | Основные поля |
|---|---|
| Tenant | name, plan (поле заложено), status |
| Store | tenant_id, name, address |
| User | tenant_id, email/login, password_hash, full_name, role (OWNER/ADMIN/STOREKEEPER/CASHIER), store_id?, is_active |
| Category | tenant_id, name, parent_id? |
| Unit | tenant_id, code (шт, кг, л), allows_fraction |
| Product | tenant_id, name, category_id, unit_id, is_weighed, sale_price NUMERIC(14,2), avg_cost NUMERIC(14,2), is_active |
| Barcode | tenant_id, product_id, code (уникален в tenant) |
| Supplier | tenant_id, name, phone |
| Purchase | tenant_id, store_id, supplier_id, number, date, created_by |
| PurchaseItem | purchase_id, product_id, qty NUMERIC(14,3), unit_cost NUMERIC(14,2) |
| StockMovement | tenant_id, store_id, product_id, type (PURCHASE/SALE/WRITE_OFF/RETURN/ADJUST), qty (±) NUMERIC(14,3), unit_cost, ref_type, ref_id, created_at, created_by |
| StockBalance | tenant_id, store_id, product_id, qty NUMERIC(14,3) — уникальный ключ (store, product) |
| Register | tenant_id, store_id, name |
| Shift | tenant_id, register_id, user_id, opened_at, closed_at, opening_cash, expected_cash, counted_cash |
| Sale | tenant_id, store_id, shift_id, client_uuid, number, total NUMERIC(14,2), status (COMPLETED), fiscal_status (NOT_FISCAL), created_at, created_by |
| SaleItem | sale_id, product_id, qty, unit_price, cost_at_sale, line_total |
| Payment | sale_id, method (CASH/CARD), amount |
| ProfitSettings (`profit_settings`, T14) | tenant_id (ключ), admin_profit_enabled (по умолчанию false), updated_by, updated_at. Нет строки — администратор не видит себестоимость и прибыль. RLS по tenant_id |
| AuditLog (`audit_log`, T15) | tenant_id, user_id (составной FK на users), action, entity, entity_id (uuid, может быть пустым), details (JSONB), created_at. RLS по tenant_id; у роли приложения нет UPDATE и DELETE (только дописывание). Индексы: (tenant_id, created_at DESC) и (tenant_id, user_id, created_at DESC) |

## Ограничения и индексы
- UNIQUE (tenant_id, client_uuid) на Sale — защита от дублей.
- UNIQUE (tenant_id, code) на Barcode.
- UNIQUE (store_id, product_id) на StockBalance.
- Индексы: Sale(tenant_id, created_at), StockMovement(tenant_id, product_id, created_at), Product(tenant_id, name).
- CHECK: qty > 0 в PurchaseItem и SaleItem; суммы ≥ 0.
- Product.min_stock NUMERIC(14,3) NOT NULL DEFAULT 0, CHECK ≥ 0 (минимальный остаток; 0 — не контролировать).
- RLS-политика на каждую таблицу с `tenant_id`.

## Правила целостности
1. Продажа атомарна (см. ARCHITECTURE.md).
2. Проведённый чек не меняется; исправление — документ возврата (позже).
3. Остаток обновляется атомарным UPDATE; есть пересчёт из журнала.
4. Себестоимость фиксируется в SaleItem.
5. Удаление товара — только «мягкое» (is_active=false), если есть история.

## Заявки (Lead) — исключение из правила `tenant_id`
Таблица `leads` принадлежит продукту, а не магазину, поэтому `tenant_id` нет. Поля: name, phone (`+998XXXXXXXXX`), store_name, city, products_range (small/medium/large/opening), comment (≤ 1000), intent (demo/callback), plan (start/business/pro или NULL), status (NEW/IN_PROGRESS/CONNECTED/REJECTED), source, ip_hash (HMAC, не сам IP), created_at, updated_at.
Защита: RLS включена без политик, у роли `pos_app` прав на таблицу нет; запись только через `lead_create()` (SECURITY DEFINER). Частичный уникальный индекс по phone для статусов NEW и IN_PROGRESS (одна открытая заявка на телефон). Лимит 5 новых заявок в час на ip_hash проверяется внутри функции. Заявки содержат персональные данные — срок хранения: Q23.

## Администраторы продукта (PlatformAdmin) — вне tenant
Таблицы `platform_admins` (login, password_hash argon2id, full_name, is_active), `platform_sessions` (token_hash SHA-256, expires_at, last_seen_at), `platform_login_attempts` (блокировка после 5 неудач на 15 минут), `platform_audit` (admin_id, action, lead_id, detail JSONB). `tenant_id` нет. RLS включена без политик, у роли `pos_app` прав на таблицы нет; доступ только через функции `admin_*` (SECURITY DEFINER), которые сами проверяют сессию по хэшу токена (внутренняя `admin_require` для `pos_app` недоступна). В `leads` добавлены `admin_note` (≤ 2000), `handled_by`, `handled_at`.

## Уведомления Telegram (умный склад, этап Б) — с `tenant_id` и RLS
`notification_recipients` (user_id уникально, enabled — разрешение для кладовщика, chat_id, locale, настройки отчётов: `report_types` text[], `schedule_mode`, `send_minutes` (0–1439, шаг 5), `weekly_day` (1–7) с проверками CHECK), `telegram_link_codes` (SHA-256 кода, срок 15 минут, одноразовый), `daily_reports` (снимок отчёта: вид `kind` = `SHIFT_CLOSE|DAILY|WEEKLY`, `slot_minutes` — время отправки по расписанию, `period_start` для недельного; уникально по `store_id + report_date + kind + slot_minutes`; без закупочных цен, прибыль в снимке только если себестоимость известна, наружу через API не отдаётся), `notification_outbox` (сообщение на получателя, статус, попытки, `next_attempt_at`, `locked_until`, безопасный `last_error`, уникально по `report_id + user_id`). Вне tenant: `telegram_poll_state` (смещение опроса; у `pos_app` нет прав). Для рабочего процесса и бота — функции SECURITY DEFINER: `notify_claim_due` (SKIP LOCKED), `notify_unreported_shifts`, `telegram_link_confirm`, `telegram_poll_offset`, `telegram_poll_save`, `telegram_chat_links`, `telegram_chat_unlink`, `telegram_chat_settings`, `telegram_chat_settings_save` (бот: только по chat_id чата-источника), `notify_schedule_candidates` (получатели отчётов по расписанию по всем магазинам; решение «пора ли» принимает приложение).

## Возвраты (T12b) — с `tenant_id` и RLS
`refunds` (id, tenant_id, store_id, sale_id, shift_id, client_uuid, number, total > 0, reason 3–200, fiscal_status = NOT_FISCAL, created_by, created_at; уникальны (tenant_id, client_uuid) и (tenant_id, number)), `refund_items` (refund_id, sale_item_id, product_id, qty > 0, unit_price, cost_at_sale, line_total), `refund_payments` (refund_id, method CASH/CARD, amount > 0). Приложению запрещены UPDATE и DELETE. Триггер `refund_items_check` под advisory-блокировкой позиции чека не даёт суммарно вернуть больше проданного количества и суммы позиции. `users.refund_allowed` — разрешение кассиру на возвраты. Складское движение — `stock_movements` типа RETURN (ref_type = refund).

## Фото товаров (T28) — с `tenant_id` и RLS
`product_images` (id, tenant_id, product_id, content_type = image/webp, data BYTEA, byte_size = octet_length(data), width, height, sha256, created_at; уникально (product_id, tenant_id) — одно фото на товар, при замене строка пересоздаётся с новым id). Хранятся в БД, чтобы попадать в ночную копию. `products.image_url` — демо-файл `/products/<имя>` или `/api/v1/product-images/<uuid>` (CHECK).
`products.plu` (T23 шаг 1б): код товара на весах, TEXT или NULL; CHECK `^[1-9][0-9]{0,7}$` (1–8 цифр без ведущих нулей); уникален в организации (частичный уникальный индекс `products_tenant_id_plu_key` по `(tenant_id, plu)` где `plu IS NOT NULL`); «только у весового товара» проверяет сервис.

## Тариф магазина (T7b)
`tenants.plan` NOT NULL, по умолчанию `START`, CHECK `START|BUSINESS|PRO`.

## Клиенты (K1) — с `tenant_id` и RLS
`customers` (id, tenant_id, name, phone `+998XXXXXXXXX` по CHECK, created_at, updated_at; уникальны (tenant_id, phone) и (id, tenant_id)). `sales.customer_id` — необязательная ссылка на клиента (составной FK, ON DELETE RESTRICT): задаётся при создании чека и не меняется. Клиентов не удаляем.

## Монеты клиентов (K2a) — с `tenant_id` и RLS
`payment_method` получил значение `COINS`. `customers.coins_balance` (целое, CHECK ≥ 0) меняется только вместе со строкой журнала в одной транзакции под блокировкой строки клиента. `loyalty_settings` (одна строка на магазин: `accrual_percent`, `max_redeem_percent` 0–100, `welcome_coins`; нет строки — всё 0). `coin_ledger` (customer_id, type = ACCRUAL/REDEEM/WELCOME/REFUND_RETURN/REFUND_REVERSAL/ADJUST, amount со знаком ≠ 0, sale_id, refund_id, note — для ADJUST обязательна, created_by): приложению запрещены UPDATE и DELETE. `refund_payments` с методом COINS — монеты, возвращённые клиенту.

## Ускорители монет (K2b) — с `tenant_id` и RLS
`coin_boosters` (title 1–100, multiplier 1.1–10.0 с одним знаком, starts_on и ends_on — даты включительно по Ташкенту, ends_on ≥ starts_on, is_active), `coin_booster_products` (booster_id, product_id; составные FK на (id, tenant_id), товар не удаляется, пока на него ссылается ускоритель). Ускорители не удаляются.

## Настройки оборудования (E1) — с `tenant_id` и RLS
`device_settings` (store_id, kind = RECEIPT_PRINTER или SCALE_LABEL, config JSON: для принтера mode, name или host и port, codepage 866/1251, drawer; для весовой этикетки prefix, length, pluStart, pluLength, valueStart, valueLength, valueKind, divisor, checkDigit; updated_by). Одна строка на магазин и вид устройства (уникально store_id + kind). Нет строки — работает `.env`. Другие виды устройств (сканер, весы, принтер этикеток) добавятся в CHECK по мере появления.

## Общий справочник товаров (B1) — **без** `tenant_id`
`catalog_directory` (id, barcode уникальный, name, category, unit_code, status APPROVED / PENDING / REJECTED, source ADMIN / IMPORT / STORE, фото `image` (WebP) + `image_content_type`, `image_width`, `image_height`, `image_sha256`, created_by, created_at, updated_at). RLS включён без политик, у роли приложения прав на таблицу нет. Доступ только функциями SECURITY DEFINER: `catalog_lookup(barcode)` и `catalog_image(id)` для магазина (только APPROVED), `admin_catalog_list/counts/save/delete/set_image/clear_image/image/import` проверяют сессию администратора по хэшу токена. Цен в таблице нет. Для готовой базы (B4): `catalog_base_count()` и `catalog_base_page(after, limit)` (только APPROVED, по штрихкоду, до 1000 за раз; EXECUTE у `pos_app`).
B2: колонка `suggested_by_tenant` (магазин, предложивший запись; только для администратора). Функция `catalog_suggest(tenant, barcode, name, category, unit_code, max_pending)` возвращает `CREATED` (запись PENDING, источник STORE), `EXISTS` (штрихкод уже есть в любом статусе) или `LIMIT` (у магазина уже `max_pending` записей на проверке); вызывается только приложением.
B1c: функция `admin_catalog_categories(token)` возвращает существующие непустые категории справочника и число записей (до 500, по убыванию числа); проверяет сессию администратора.
Магазины в админке (T7c): функции `admin_tenants_list(token, pattern, limit, offset)` (организация, магазин, владелец, тариф, число активных пользователей и касс) и `admin_tenant_set_plan(token, tenant_id, plan)` (START, BUSINESS или PRO; запись в `platform_audit` с `detail = {tenantId, from, to}`, если тариф изменился). Обе проверяют сессию администратора и вызываются только приложением.
## Заложено на будущее (в демо не реализуем)
Batch (партии, сроки), SerialNumber (IMEI), ProductVariant, LoyaltyAccount, Expense, Branch-перемещения, Subscription.
