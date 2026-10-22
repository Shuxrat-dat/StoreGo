# Запросы организациям по фискализации и оплатам

Подготовлено 22.10.2026 по итогам исследования `docs/FISCAL_PAYMENTS.md` и решения D44: фискализацию магазин оплачивает напрямую провайдеру кассы, в тариф StoreGo она не входит.

## Перед отправкой

- Заполните поля в квадратных скобках: `[Название компании]`, `[ИНН]`, `[ФИО]`, `[должность]`, `[телефон]`, `[e-mail]`.
- Отправляет владелец от имени своей компании. Ответ по существу дают на запрос от юрлица или ИП, а не от частного лица.
- **Язык.** Государственный язык — узбекский. Можно ли подать обращение в госорган на русском — **проверить по официальным источникам** (Закон «Об обращениях физических и юридических лиц»). Письма 1 и 2 есть и на uz-Latn (сразу после русского текста) — перевод мой, должен проверить носитель языка. Можно отправить узбекский вариант или оба.
- **Сроки ответа** госорганов здесь не указаны — **проверить по тому же закону**.
- Каналы подачи указаны ориентировочно, актуальность проверьте на сайтах организаций.
- Ответы сохраняйте в `docs/` (или присылайте мне), чтобы закрыть вопросы Q31 и Q3/Q19 в DECISIONS.md.

| № | Кому | Канал (проверить) | Что закрывает |
|---|---|---|---|
| 1 | Налоговый комитет Республики Узбекистан | Обращение через my.gov.uz / виртуальную приёмную soliq.uz / личный кабинет my.soliq.uz | Q31: нужен ли StoreGo собственный реестр |
| 2 | НИЦ «Yangi texnologiyalar» (оператор фискальных данных) | Через контакты на soliq.uz / официальное письмо | Порядок и стоимость интеграции, фискальный модуль |
| 3 | REGOS SOFTWARE | Заявка на regos.uz, Telegram @regos_manager_bot, +998 55 501 00 30 (с сайта REGOS) | Партнёрская интеграция VCR |
| 4 | Банки-эквайеры (2–3 банка) | Отдел корпоративного бизнеса / эквайринга банка | Терминалы Uzcard/Humo, UzQR |

Запросы к Payme и Click — отдельно, после выбора провайдера кассы (иначе непонятно, кто делает фискальный чек при QR-оплате).

---

## 1. Налоговый комитет Республики Узбекистан

**Тема:** О порядке применения виртуальной кассы программой учёта, которая передаёт чеки в зарегистрированную виртуальную кассу

Председателю Налогового комитета Республики Узбекистан

от [Название компании], ИНН [ИНН],
адрес: [адрес], тел.: [телефон], e-mail: [e-mail]

Уважаемый председатель!

[Название компании] разрабатывает программу StoreGo для учёта товаров и продаж в розничных магазинах (каталог товаров, склад, кассовый интерфейс, отчёты). Программа работает как облачный сервис по подписке.

Мы не планируем выдавать покупателям собственные чеки StoreGo вместо чека онлайн-ККМ. Мы планируем такую схему:

1. Кассир оформляет продажу в StoreGo.
2. StoreGo передаёт данные чека (товары с кодами ИКПУ, кодом упаковки, ставкой НДС, суммы, способы оплаты) по API в виртуальную кассу другого разработчика, включённую в Государственный реестр виртуальных касс. Магазин сам заключает договор с этим разработчиком и регистрирует виртуальную кассу в налоговом органе.
3. Фискальный чек формирует и выдаёт покупателю эта виртуальная касса через свой фискальный модуль. StoreGo сохраняет фискальный признак и ссылку на QR-код чека.

Нам известно разъяснение о том, что программы учёта, применяемые в розничной торговле, подлежат интеграции с информационными системами налоговых органов и внесению в Государственный реестр виртуальных касс (Положение, приложение № 1 к постановлению Кабинета Министров № 943 от 23.11.2019; ответственность — статья 227-1 Налогового кодекса).

Просим разъяснить:

1. Соответствует ли законодательству описанная схема, при которой фискальный чек выдаёт зарегистрированная виртуальная касса другого разработчика, а StoreGo передаёт ей данные продажи?
2. Обязана ли в этом случае сама программа StoreGo быть включена в Государственный реестр виртуальных касс и иметь центр технического обслуживания?
3. Несёт ли магазин или разработчик StoreGo ответственность по статье 227-1 Налогового кодекса при такой схеме?
4. Какие требования, введённые Указом Президента № УП-246 от 10.12.2025 (ограничение наличных по ИКПУ, запрет чека на просроченный товар и др.), распространяются на виртуальные кассы и на программы учёта, передающие им данные?
5. Каков действующий порядок включения программного продукта в Государственный реестр виртуальных касс: перечень документов, какие организации выдают заключения, сроки рассмотрения? Какая редакция постановления № 943 действует сейчас?
6. При возврате товара: достаточно ли, чтобы документ возврата формировала та же виртуальная касса по данным, переданным из StoreGo?

С уважением,
[ФИО], [должность]
[Название компании]
[дата]

### 1 (uz-Latn). Soliq qo‘mitasiga

> Перевод мой — перед отправкой проверить носителю языка (и официальное название Комитета на сайте soliq.uz).

**Mavzu:** Ro‘yxatdan o‘tgan virtual kassaga cheklarni uzatuvchi hisob dasturi tomonidan virtual kassani qo‘llash tartibi to‘g‘risida

O‘zbekiston Respublikasi Soliq qo‘mitasi raisiga

[Kompaniya nomi], STIR [STIR],
manzil: [manzil], tel.: [telefon], e-mail: [e-mail]

Hurmatli rais!

[Kompaniya nomi] chakana savdo do‘konlari uchun tovarlar va savdolarni hisobga olish dasturi — StoreGo’ni ishlab chiqmoqda (tovarlar katalogi, ombor, kassa interfeysi, hisobotlar). Dastur obuna asosidagi bulutli xizmat sifatida ishlaydi.

Biz xaridorlarga onlayn nazorat-kassa mashinasi (onlayn-NKM) cheki o‘rniga StoreGo’ning o‘z cheklarini berishni rejalashtirmaymiz. Biz quyidagi sxemani rejalashtirmoqdamiz:

1. Kassir savdoni StoreGo’da rasmiylashtiradi.
2. StoreGo chek ma’lumotlarini (MXIK kodi, qadoq kodi va QQS stavkasi ko‘rsatilgan tovarlar, summalar, to‘lov usullari) API orqali Virtual kassalar davlat reyestriga kiritilgan boshqa ishlab chiqaruvchining virtual kassasiga uzatadi. Do‘kon ushbu ishlab chiqaruvchi bilan o‘zi shartnoma tuzadi va virtual kassani soliq organida ro‘yxatdan o‘tkazadi.
3. Fiskal chekni ushbu virtual kassa o‘zining fiskal moduli orqali shakllantiradi va xaridorga beradi. StoreGo fiskal belgini va chek QR-kodining havolasini saqlaydi.

Bizga chakana savdoda qo‘llaniladigan hisob dasturlari soliq organlarining axborot tizimlari bilan integratsiya qilinishi va Virtual kassalar davlat reyestriga kiritilishi lozimligi to‘g‘risidagi tushuntirish ma’lum (Vazirlar Mahkamasining 2019-yil 23-noyabrdagi 943-son qaroriga 1-ilova — Nizom; javobgarlik — Soliq kodeksining 227-1-moddasi).

Quyidagilarni tushuntirib berishingizni so‘raymiz:

1. Fiskal chekni boshqa ishlab chiqaruvchining ro‘yxatdan o‘tgan virtual kassasi beradigan, StoreGo esa unga savdo ma’lumotlarini uzatadigan ushbu sxema qonunchilikka muvofiqmi?
2. Bu holatda StoreGo dasturining o‘zi Virtual kassalar davlat reyestriga kiritilishi va texnik xizmat ko‘rsatish markaziga ega bo‘lishi shartmi?
3. Bunday sxemada do‘kon yoki StoreGo ishlab chiqaruvchisi Soliq kodeksining 227-1-moddasi bo‘yicha javobgar bo‘ladimi?
4. Prezidentning 2025-yil 10-dekabrdagi PF-246-son Farmoni bilan joriy etilgan talablardan (MXIK bo‘yicha naqd pul bilan hisob-kitobni cheklash, muddati o‘tgan tovarga chek berishni taqiqlash va boshqalar) qaysilari virtual kassalarga hamda ularga ma’lumot uzatuvchi hisob dasturlariga tatbiq etiladi?
5. Dasturiy mahsulotni Virtual kassalar davlat reyestriga kiritishning amaldagi tartibi qanday: hujjatlar ro‘yxati, qaysi tashkilotlar xulosa beradi, ko‘rib chiqish muddatlari? 943-son qarorning qaysi tahriri hozir amalda?
6. Tovar qaytarilganda: qaytarish hujjatini StoreGo’dan uzatilgan ma’lumotlar asosida xuddi shu virtual kassa shakllantirishi yetarlimi?

Hurmat bilan,
[F.I.Sh.], [lavozim]
[Kompaniya nomi]
[sana]

---

## 2. НИЦ «Yangi texnologiyalar» (оператор фискальных данных)

**Тема:** Запрос о порядке интеграции программного продукта и выдаче фискальных модулей

Директору Научно-информационного центра «Yangi texnologiyalar»

от [Название компании], ИНН [ИНН],
тел.: [телефон], e-mail: [e-mail]

[Название компании] разрабатывает облачную программу учёта и кассы StoreGo для розничных магазинов. Сейчас мы выбираем способ выдачи фискальных чеков нашими клиентами и рассматриваем два варианта:

- **А.** Интеграция StoreGo с виртуальными кассами, уже включёнными в Государственный реестр.
- **Б.** Включение StoreGo в Государственный реестр виртуальных касс как собственной виртуальной кассы.

Просим сообщить:

1. Порядок интеграции программного продукта с информационной системой оператора фискальных данных: как подать заявление, какой договор заключается, сроки, стоимость (если есть).
2. Предоставляется ли разработчику техническая документация (протокол обмена, формат чека, тестовая среда) до заключения договора или после?
3. Какие типы фискальных модулей сейчас выдаются для виртуальных касс (аппаратный с адаптером, программный, облачный)? Можно ли использовать один фискальный модуль для нескольких кассовых мест одного магазина?
4. Стоимость для предпринимателя: плата за фискальный модуль и услуги оператора (1 БРВ в год — верно ли это на 2026 год?), разовые платежи при выдаче, замене и смене адреса модуля.
5. Обязательные реквизиты фискального чека виртуальной кассы на сегодня: ИКПУ, код упаковки, ставка НДС, коды маркировки (с какой даты и для каких товаров), данные об оплате через UzQR, банковской картой, социальной картой.
6. Требования к виртуальным кассам по Указу № УП-246 от 10.12.2025 и порядок технического освидетельствования (заключения о соответствии) в вашем центре: сроки и стоимость.
7. Может ли разработчик программного продукта заключить договор с уже существующим центром технического обслуживания вместо создания собственного?
8. Есть ли требование, чтобы данные чеков и программа размещались на серверах в Республике Узбекистан?

С уважением,
[ФИО], [должность]
[Название компании]
[дата]

### 2 (uz-Latn). «Yangi texnologiyalar» ilmiy-axborot markaziga

> Перевод мой — перед отправкой проверить носителю языка.

**Mavzu:** Dasturiy mahsulotni integratsiya qilish va fiskal modullarni berish tartibi to‘g‘risida so‘rov

«Yangi texnologiyalar» ilmiy-axborot markazi direktoriga

[Kompaniya nomi], STIR [STIR],
tel.: [telefon], e-mail: [e-mail]

[Kompaniya nomi] chakana savdo do‘konlari uchun StoreGo bulutli hisob va kassa dasturini ishlab chiqmoqda. Hozirda mijozlarimiz fiskal cheklarni qanday usulda berishini tanlamoqdamiz va ikki variantni ko‘rib chiqmoqdamiz:

- **A.** StoreGo’ni Davlat reyestriga kiritilgan virtual kassalar bilan integratsiya qilish.
- **B.** StoreGo’ni o‘z virtual kassasi sifatida Virtual kassalar davlat reyestriga kiritish.

Quyidagilar haqida ma’lumot berishingizni so‘raymiz:

1. Dasturiy mahsulotni fiskal ma’lumotlar operatorining axborot tizimi bilan integratsiya qilish tartibi: ariza qanday beriladi, qanday shartnoma tuziladi, muddatlar, narxi (agar mavjud bo‘lsa).
2. Ishlab chiqaruvchiga texnik hujjatlar (ma’lumot almashish protokoli, chek formati, test muhiti) shartnoma tuzilgunga qadar beriladimi yoki undan keyinmi?
3. Hozirda virtual kassalar uchun fiskal modullarning qaysi turlari beriladi (adapterli apparat, dasturiy, bulutli)? Bitta do‘konning bir nechta kassa joyi uchun bitta fiskal moduldan foydalanish mumkinmi?
4. Tadbirkor uchun narx: fiskal modul va operator xizmatlari uchun to‘lov (yiliga 1 BHM — 2026-yil uchun shu to‘g‘rimi?), modulni berish, almashtirish va manzilini o‘zgartirishda bir martalik to‘lovlar.
5. Bugungi kunda virtual kassa fiskal chekining majburiy rekvizitlari: MXIK, qadoq kodi, QQS stavkasi, markirovka kodlari (qaysi sanadan va qaysi tovarlar uchun), UzQR, bank kartasi va ijtimoiy karta orqali to‘lov ma’lumotlari.
6. 2025-yil 10-dekabrdagi PF-246-son Farmon bo‘yicha virtual kassalarga qo‘yiladigan talablar va markazingizda texnik ko‘rikdan o‘tkazish (muvofiqlik xulosasini olish) tartibi: muddatlar va narxi.
7. Dasturiy mahsulot ishlab chiqaruvchisi o‘z markazini tashkil etish o‘rniga mavjud texnik xizmat ko‘rsatish markazi bilan shartnoma tuzishi mumkinmi?
8. Cheklar ma’lumotlari va dasturning O‘zbekiston Respublikasi hududidagi serverlarda joylashtirilishi talab etiladimi?

Hurmat bilan,
[F.I.Sh.], [lavozim]
[Kompaniya nomi]
[sana]

---

## 3. REGOS SOFTWARE (REGOS: VCR)

**Тема:** Партнёрская интеграция REGOS: VCR с облачной программой учёта StoreGo

Здравствуйте!

Мы — [Название компании], разработчик облачной программы учёта и кассы StoreGo для розничных магазинов Узбекистана. Хотим, чтобы наши клиенты выдавали фискальные чеки через REGOS: VCR. Договор и оплату за VCR магазин оформляет напрямую с вами; StoreGo передаёт продажи в VCR по API.

Ответьте, пожалуйста, на вопросы:

**Техническая часть**
1. Где работает API VCR: локально на компьютере кассы (адрес и порт) или через ваш облачный сервер? Нам важно, чтобы касса работала при пропадании интернета.
2. Можно ли получить полную документацию по методам `Receipt.Sale`, `Receipt.Refund`, `ZReport.Open`/`ZReport.Close`, `Receipt.CheckQRCodeUrl`, `Payment.*` и тестовый доступ к `vcr-test.regos.uz`?
3. Работает ли рабочий API по HTTPS? Как устроена авторизация для внешней программы?
4. Какие поля обязательны в чеке (ИКПУ, код упаковки, НДС, коды маркировки, виды оплаты)? Выполняет ли VCR сама проверки по Указу УП-246 (ограничение наличных по ИКПУ, просроченный товар)?
5. Что происходит, если VCR недоступна в момент продажи: очередь, повтор, защита от повторного фискального чека при повторной отправке?
6. Поддерживает ли VCR через API оплату по UzQR (динамический QR на экране покупателя) и банковские терминалы — какие модели и какие банки?
7. Одна VCR — одно кассовое место. Как подключить магазин с 2–3 кассами?

**Коммерческая часть**
8. Актуальные цены для магазина, который не пользуется сервисом REGOS: подключение фискального модуля, абонплата, обязательное техобслуживание, адаптер. На сайте указаны 1 БРВ, 100 000 сум/мес, 55 000 сум/год, адаптер 250 000 сум — актуально ли?
9. Есть ли партнёрская программа для разработчиков: специальная цена для магазинов-клиентов StoreGo при 10, 100 и 500 кассах, вознаграждение партнёру?
10. Кто регистрирует VCR в налоговой и сопровождает магазин (поддержка, выезд) — вы напрямую или через партнёра?
11. Нужен ли договор между [Название компании] и REGOS для использования API, и на каких условиях?

Контакт: [ФИО], [телефон], [e-mail]

---

## 4. Банк-эквайер (отправить в 2–3 банка)

**Тема:** Подключение магазинов к эквайрингу Uzcard/Humo и UzQR с интеграцией в программу учёта

Здравствуйте!

[Название компании] разрабатывает облачную программу учёта и кассы StoreGo для розничных магазинов. Наши клиенты (магазины) будут сами заключать с банком договор эквайринга. Мы хотим, чтобы касса StoreGo могла передавать сумму на терминал банка и получать результат оплаты, а также показывать покупателю QR-код UzQR.

Просим сообщить:

**Терминалы Uzcard/Humo**
1. Тарифы для торговой точки: комиссия по Uzcard и Humo, аренда или покупка терминала, сроки зачисления.
2. Какие модели терминалов вы выдаёте? Принимает ли один терминал и Uzcard, и Humo?
3. Есть ли протокол интеграции терминала с кассовой программой (ECR / интеграция с ПК кассы — USB, COM, сеть)? Можно ли получить документацию и тестовый терминал? Нужна ли сертификация программы у банка или процессингового центра?
4. Как через интеграцию проводится возврат (отмена оплаты) на карту?

**UzQR**
5. Условия подключения магазина к UzQR и ваша ставка комиссии.
6. Предоставляете ли вы API для динамического QR-кода (сумма конкретного чека) и уведомления кассовой программы об успешной оплате? Документация и тестовая среда.
7. Как сверить оплату по статическому QR-стикеру с конкретным чеком в программе?

**Общее**
8. Есть ли партнёрская программа для разработчиков кассового ПО, которые приводят магазины-клиенты?

Контакт: [ФИО], [телефон], [e-mail]

Банки для запроса (открытые тарифы найдены у них — см. `docs/FISCAL_PAYMENTS.md`, раздел 3.2): NBU, Ipotekabank, Hamkorbank, Kapitalbank, Anorbank. Выберите 2–3, в которых у магазинов-пилотов уже есть счёт.
