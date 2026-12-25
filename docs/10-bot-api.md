# CRM AlphaDigital · API для бота

«CRM рахує, бот доставляє». CRM складає події в чергу (outbox), AI-бот власника щохвилини їх забирає, показує в Telegram і підтверджує. Сама CRM у Telegram нічого не пише: немає вебхука, немає `setWebhook`, немає викликів `api.telegram.org`. Контракт сумісний з marketing-crm-spec (`docs/10-bot-api.md` там). Відмінності зібрано в кінці.

- **Адреса:** `https://alphacrmleadgen.vercel.app`, усі шляхи `/api/bot/…`.
- **Опис машиною:** `GET /api/bot/openapi.json` (OpenAPI 3.1, генерується з реєстру ендпоінтів `src/lib/botApi.ts`).

## Доступ

| Заголовок | Що це |
|---|---|
| `Authorization: Bearer crm_…` | Токен бота. Власник випускає його в **Налаштування → Інтеграції → Бот → «Випустити токен»**. Токен показується один раз, у базі зберігається лише SHA-256. «Перевипустити» робить старий токен недійсним одразу. |
| `X-Acting-Telegram-Id: 717526393` | Людина, від імені якої дія. CRM застосовує її права: ліди тих воронок, які її роль може бачити чи редагувати. Обовʼязковий для всіх дій і читання, крім `outbox/*`, `users`, `openapi.json`. |
| `Idempotency-Key: <до 200 символів [\w.:-]>` | Необовʼязковий, для `POST`/`PATCH`/`PUT`. Повтор з тим самим ключем повертає ту саму відповідь з `replayed: true` і нічого не робить удруге. |

**Люди бота** налаштовуються там само: «Люди бота» — це імʼя (як в «Задачах»), Telegram id і обліковий запис CRM. Власник (717526393) є завжди. Людина без облікового запису CRM діяти не може.

## Відповіді й помилки

Успіх: `{ "ok": true, … }`. Помилка — **завжди** JSON:

```json
{ "ok": false, "error": "Задачу вже виконано", "code": "conflict" }
```

| HTTP | `code` | Коли |
|---|---|---|
| 400 | `bad_request` | Немає або невірний `X-Acting-Telegram-Id`, невірне тіло, немає такої стадії, поле не можна змінювати |
| 401 | `unauthorized` | Невірний або відкликаний токен |
| 403 | `forbidden` | Людину не привʼязано, у неї немає облікового запису CRM |
| 403 | `scope_denied` | Немає прав на цей лід. У відповіді є `area: "leads"`, `areaLabel` |
| 403 | `test_mode` | Тестовий режим, а діє не власник. `error` = `"test mode"` |
| 404 | `not_found` | Немає ліда, задачі або зустрічі |
| 409 | `conflict` | Стан уже змінився: задачу виконано, лід уже на «Зустріч проведена», «Передзвонити» вже створено |
| 429 | `rate_limited` | Понад 120 запитів за хвилину |

Повторне натискання кнопки дає **409**. Бот показує `error` і прибирає застарілі кнопки.

## Загальні правила обʼєктів

- **`url`.** Кожен обʼєкт має `url`: публічну https-адресу сторінки в CRM.
  - Лід: `…/leads/{N}`.
  - Задача: картка її ліда або `…/tasks`.
- **`code`.** Лід має `code: "#N"`. Задача має `code: "T-<id>"`. Посилання на лід у шляху може бути `#N`, `N` або id.
- **Час.** Записується як `…At` / `dueAt` у форматі ISO UTC з `Z`, плюс `…Local`: `"YYYY-MM-DD HH:MM"` у поясі власника (налаштування `ownerTimeZone`, за замовчуванням `Europe/Warsaw`). Зустрічі мають ще `atKyiv` (`"HH:MM"`): клієнтам час кажемо київський.
- **Телефони.**
  - Повністю (`phone`) — лише там, де номер треба набрати:
    - `lead.new`, `lead.repeat`;
    - черга дзвінків, ранковий план, `calls.next`;
    - `meeting.confirm_client`.
  - Скрізь інакше — `phoneMasked`, наприклад `+380 99 ••• •• 01`.
- **Без видалення.** Видалення через API немає.

## Черга подій (outbox)

### `POST /api/bot/outbox/claim?limit=50`

Бот кличе цей ендпоінт **щохвилини**. Саме в цей момент CRM створює події, час яких настав: нагадування, план, перший дзвінок. Тому окремого cron немає.

Оренда триває 2 хв: те, що не підтвердили за 2 хв, видається знову.

```json
{ "ok": true, "leaseSeconds": 120, "events": [
  { "id": "evt_9f2c…", "type": "lead.new", "dueAt": "2026-12-18T11:00:00.000Z", "attempt": 1, "data": { … } }
] }
```

### `POST /api/bot/outbox/ack`

Тіло: `{ "results": [ { "id": "evt_…", "ok": true }, { "id": "evt_…", "ok": false, "error": "chat not found" } ] }`. Можна й коротко: `{ "ids": [...] }`.

Відповідь: `{ ok, delivered: [], retry: [{ id, at }], failed: [], ignored: [] }`.

- **Повтори:** через 1, 5 і 30 хв; після 4-ї невдалої спроби подія переходить у `failed`. Власник бачить таку подію в Налаштуваннях і може натиснути «Повторити».
- **Повторне підтвердження** нічого не ламає: подія потрапить в `ignored`.

### Правила

- **Застарілі.** Нагадування старші за 6 год закриваються як застарілі й не видаються. Це стосується `meeting.reminder`, `meeting.confirm_client`, `task.due`, `morning.plan`, `calls.next`.
- **Digest.** Понад 5 подій одній людині за один claim згортаються в одну `digest.batch`.
  - Ніколи не групуються: `meeting.reminder`, `meeting.confirm_client`, `morning.plan`, `calls.next`, `transcript.ready`.
- **Тиша.** Тиха пора власника — 21:00–09:00 (налаштовується). Нагадування про задачі, план і дзвінки в цей час не створюються. `lead.new` і `task.auto_push` чекають до 09:00.
  - Виняток: нагадування про зустріч, яка сама починається в тишу.
- **Тестовий режим.** Увімкнено за замовчуванням.
  - Подія для іншої людини приходить власнику копією: `recipients` = власник, `buttons` = `["open"]`, `testFor: { name, role }`.
  - Дії від імені не-власника повертають `403 test_mode`.

### Конверт `data`

Кожна подія має `recipients: [{ telegramId, name }]`, `chatId: null` і `buttons: string[]` (лише назви кнопок) та, можливо, `testFor`. Решта полів залежить від типу.

## Типи подій

| type | Коли | Кому | Головні поля | buttons |
|---|---|---|---|---|
| `lead.new` | Нова заявка (вебхук, аркуш FB) | власнику | `lead{ id, code, url, name, phone, from }` | `open` |
| `lead.repeat` | Повторна заявка до наявного ліда | власнику | `lead{…, phone}`, `repeatOf`, `request{ from, name, phone }` | `open` |
| `meeting.reminder` | За 120, 60, 30, 10 хв і в момент початку (`offset`) | власнику | `offset`, `meeting{ code, url, name, at, atLocal, atKyiv }`, `lead`; при 120 ще `calendar{ google, ics }` | 120: `remembered`, `calendar`, `open`; 0: `meeting_inprogress`, `meeting_held`, `meeting_reschedule`, `meeting_missed`, `open`; інші: `open` |
| `meeting.confirm_client` | За 3–2 год до зустрічі, якщо є телефон | власнику | `meeting`, `lead{…, phone}`, `lang`, `clientText` (готовий текст мовою клієнта) | `open` |
| `task.due` | Зранку в день задачі (о `workdayStart`) і за 30 хв до часу | виконавцю (за імʼям у «Люди бота»), інакше власнику | `when: "morning" \| "before30"`, `task{ id, code, url, title, dueAt, dueAtLocal, assignee, lead }` | `done`, `postpone_tomorrow`, `open` |
| `task.auto_push` | Створено «Запушити» після КП, «Попередньо погоджено», «Інвойс», «Зустріч проведена» | власнику | `stage{ id, label }`, `task`, `lead` | `done`, `postpone_tomorrow`, `open` |
| `morning.plan` | Пн–пт, за 30 хв до `workdayStart` (12:00) | власнику | `day`, `meetings[]`, `tasks[]`, `queue[]`, `prepayment[]`, `prepaymentDays` | `calls_next`, `open` |
| `calls.next` | Пн–пт о `workdayStart`: перший контакт | власнику | `contact{ lead{…, phone}, stage, idleDays, agreedAt, template }`, `left` | `called`, `no_answer`, `skip`, `later`, `open` |
| `transcript.ready` | Mac-воркер розпізнав розмову з картки ліда («Розмови») | власнику | `lead`, `fields{ name, projectName, niche, service, budget, amount, currency, siteStructure, languages, projectDeadline, siteWhen, geo, comment }`, `call{ id, source, durationSec, language, createdAt, segments[{ start, end, text }], text }`, `answer{ method, path, url }` | `open` |
| `chat.message` | Клієнт написав у Telegram / WhatsApp (розмова привʼязана до ліда). Сплеск повідомлень — один пуш на 2 хв. Тихі години 22:00–08:00 (час власника): пушів немає, крім лідів на «Попередньо погоджено» та «Інвойс»; нічне повідомлення — один пуш на клієнта о 08:00 (`night: true`) | власнику | `lead`, `channel`, `text` — готовий рядок «Олена (Квіткова Лавка): текст…» (до 140 символів), `night` | `open` |
| `digest.batch` | Понад 5 подій одній людині за claim (`transcript.ready` не згортається ніколи) | тому ж | `count`, `counts{ leads, tasks, meetings, other }`, `links[]`, `items[]` (перші 10) | `open` |

**Порядок черги дзвінків** (`queue`, `calls.next`):
1. домовлені на час сьогодні;
2. «Новий лід»;
3. «Кваліфікація»;
4. «Інвойс»;
5. «Попередньо погоджено»;
6. «Зустріч проведена»;
7. КП;
8. «Зустріч призначена»;
9. «Цільовий лід»;
10. решта.

«Кваліфікація» і «Цільовий лід» — різні стадії. Стадія шукається за id або за точною назвою. «Передоплата отримана» в чергу не входить: її ліди, що стоять без дії понад N днів, ідуть окремим списком `prepayment`.

## Дії кнопок

Усі дії потребують `X-Acting-Telegram-Id`. Вони виконуються з правами цієї людини й записують LeadAction `bot`, а в історії ліда — «через бота: Імʼя».

| Кнопка | Виклик | Тіло | 409 |
|---|---|---|---|
| `done` | `POST /api/bot/tasks/{id}/done` | — | задачу вже виконано |
| `postpone_tomorrow` | `POST /api/bot/tasks/{id}/postpone` | `{ to? }`; без `to` — завтра на той самий час | задачу вже виконано |
| `remembered` | `POST /api/bot/meetings/{ref}/remembered` | — | — |
| `calendar` | посилання `data.calendar.google` / `.ics` (без виклику API) | | |
| `meeting_inprogress` | `POST /api/bot/meetings/{ref}/inprogress` | — | — |
| `meeting_held` | `POST /api/bot/meetings/{ref}/held` | — | уже «Зустріч проведена» |
| `meeting_reschedule` | `POST /api/bot/meetings/{ref}/reschedule` | `{ to: ISO }` | — |
| `meeting_missed` | `POST /api/bot/meetings/{ref}/missed`; створює задачу «Передзвонити» на наступний робочий день | — | «Передзвонити» вже є |
| `called` / `no_answer` | `POST /api/bot/leads/{ref}/touch` | `{ result: "called" \| "no_answer" }` | — |
| `skip` / `later` | `POST /api/bot/calls/next` | `{ leadId, action: "skip" \| "later" }` | — |
| `calls_next` | `POST /api/bot/calls/next` | `{}` | — |
| `open` | посилання `url` обʼєкта | | |

Подробиці деяких дій:
- **`no_answer`** на «Кваліфікація» чи «Зустріч проведена» — це касання; на третьому лід переходить у НДЗ. На інших стадіях — запис про дзвінок.
- **`touch` і `calls/next`** повертають `next: { contact, left }`, тобто наступний контакт черги. Бот одразу показує його як `calls.next`.
- **`skip`** прибирає контакт до кінця дня, **`later`** — на 2 год.

## Розмова з AI (голос → поля)

| Що | Виклик |
|---|---|
| Пошук ліда | `GET /api/bot/leads?q=` — `#N`, телефон (від 5 цифр), імʼя, проєкт, Instagram, Telegram, email |
| Картка | `GET /api/bot/leads/{ref}` — `lead`, `stages`, `fields`, `editableFields`, `comments`, `tasks`, `meeting`, `agreedCall` |
| Поля картки | `PATCH /api/bot/leads/{ref}` `{ fields: { … }, dryRun? }`. Поля: name, projectName, phone, email, telegram, instagram, niche, geo, service, budget, siteWhen, amount, currency, messenger, siteStructure, languages, paymentSystem, projectDeadline, caseUrl |
| Коментар | `POST /api/bot/leads/{ref}/comments` `{ text, dryRun? }` |
| Стадія | `POST /api/bot/leads/{ref}/stage` `{ stage: "PRE_AGREED" \| "Попередньо погоджено", dryRun? }` |
| Задача | `POST /api/bot/leads/{ref}/tasks` `{ title, dueAt?, dryRun? }` |
| Зустріч | `PUT /api/bot/leads/{ref}/meeting` `{ at, dryRun? }` — призначити або перенести |
| Черга дзвінків | `GET /api/bot/calls/queue` |
| Ранковий план | `GET /api/bot/plan` |
| Люди | `GET /api/bot/users` |

`dryRun=true` (у тілі або в query) повертає `would: [...]`, тобто що зміниться, і **нічого не пише**. Спершу показуйте людині `would`, потім робіть виклик без `dryRun`.

## AI-розбір розмови (`transcript.ready` → відповідь)

1. Бот забирає `transcript.ready` (claim/ack як зазвичай). Якщо транскрипт треба перечитати — `GET /api/bot/conversations/{call.id}`.
2. Бот (AI) складає JSON і надсилає `POST /api/bot/conversations/{call.id}/analysis` (Bearer-токен; `X-Acting-Telegram-Id` необовʼязковий).
3. **У лід нічого не пишеться.** Власник у картці → «Розмови» → «Пропозиції AI» по кожному полю тисне «Застосувати / Відхилити / Редагувати». Задача «наступний крок» теж створюється лише після «Застосувати».
4. Повторний POST замінює пропозиції; поля, по яких власник уже вирішив, лишаються з його рішенням. `dryRun=true` — нічого не зберігає.

Схема (усі поля необовʼязкові, хоча б одне; нічого не вигадувати — лише те, що є в транскрипті):

| Поле | Тип | Куди йде після «Застосувати» |
|---|---|---|
| `summary` | рядок, 5–7 речень | коментар «Підсумок розмови (AI, підтверджено)» |
| `needs` | рядки[] | лише в КП («Ваша задача», «Мета») |
| `niche` | рядок | `niche` |
| `siteType` | рядок (бажано з послуг CRM: «АІ лендос», «АІ корпоративний», «АІ каталог», «ШБ лендинг», …) | `service` |
| `pages` | `[{ name, blocks[] }]` | `siteStructure` |
| `languages` | рядки[] (`uk`, `en`, `pl`, `ru`) | `languages` (+ «Додаткова мова») |
| `budget` | рядок | `budget` |
| `deadline` | рядок | `projectDeadline` |
| `objections` | рядки[] | лише в розборі |
| `competitors` | рядки[] (назви або посилання) | лише в розборі |
| `nextStep` | рядок | задача (дедлайн — завтра) |
| `kpDraft` | `{ problem, solution, structure, timeline, price, paymentStages }` | лише в КП; `price` — «від …» з цін сайту, `paymentStages` — як в оферті: 50 € на старті → 50% після перших 2 блоків (мінус 50 €) → 50% після готового сайту |

Приклад відповіді:

```json
{ "summary": "Олена має магазин квітів у Львові …", "needs": ["заявки з Google", "каталог з цінами"], "niche": "квіти", "siteType": "АІ каталог",
  "pages": [{ "name": "Головна", "blocks": ["Перший екран", "Хіти", "Відгуки"] }, { "name": "Каталог", "blocks": ["Фільтри", "Картки товарів"] }],
  "languages": ["uk", "en"], "budget": "до 600 €", "deadline": "до 15.02", "objections": ["дорожче за Tilda"], "competitors": ["https://example-flowers.com"],
  "nextStep": "Надіслати КП до пʼятниці", "kpDraft": { "price": "від 550 €", "timeline": "3–4 тижні" } }
```

Відповідь CRM: `{ ok:true, analysis:{ id, fields[], warnings[], replaced }, next }`. Помилки: 400 — жодного поля / невірний формат; 404 — немає розмови; 409 — транскрипт ще не готовий.

## Відмінності від marketing-crm-spec

- **Помилки.** `code` є в кожній помилці. Тестовий режим: `403 { error: "test mode", code: "test_mode" }`; у еталоні `code` немає.
- **Обʼєкти й коди.** Ліди мають `#N`, а не `L-N`. Задачі — `T-<id>` (id, не порядковий номер). Відділів і керівників у `users` немає.
- **Створення подій.** Події, час яких настав, створюються під час claim. В еталоні їх заздалегідь складає воркер.
- **Час.** У конверті й `data` — UTC з `Z` плюс `…Local` у поясі власника (Europe/Warsaw); в еталоні — київський зсув. Для зустрічей є `atKyiv`.
- **Digest.** Категорії `counts`: `leads`, `tasks`, `meetings`, `other`.
- **Групові чати.** Їх немає: `chatId` завжди `null`. Групове «Новий лід #N» шле старий бот CRM (`TELEGRAM_BOT_TOKEN`), як і раніше.
- **Безпека.** Немає списку дозволених IP. Є ліміт 120 запитів на хвилину. `Idempotency-Key` приймається на всіх `POST`/`PATCH`/`PUT`.
- **Пінги.** Немає `task.ping` і троттлінгу пінгів.
