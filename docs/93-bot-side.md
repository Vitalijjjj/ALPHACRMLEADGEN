# Що зробити на боці бота (CRM AlphaDigital)

Цей файл — для AI-бота (Claude Code з Telegram-плагіном). Бот уже працює з першою CRM (marketing-crm-spec) за схемою «CRM рахує, бот доставляє», тож обгортку можна перевикористати. Повний контракт описано в `docs/10-bot-api.md` і в `GET /api/bot/openapi.json`.

## 0. Що вже є в CRM

- **Адреса:** `https://alphacrmleadgen.vercel.app/api/bot/…`.
- **Токен:** `Authorization: Bearer crm_…`. Власник випускає його в Налаштування → Інтеграції → Бот; токен показується один раз.
- **Від чийого імені:** `X-Acting-Telegram-Id` — Telegram id людини, яка натиснула кнопку чи написала боту. Власник — `717526393`.
- **Помилки:** `{ ok:false, error, code }`. Тексти `error` українською, їх можна показувати людині як є.
- **Тестовий режим** увімкнено.

## Що дописати (за порядком)

### 1. Токен і адреса

- Токен: файл `crm-alpha-token` з правами 600 поруч із токеном першої CRM, поза будь-якою синхронізацією. Його записує людина; бот лише читає його (обрізаючи перенос рядка в кінці) і ніколи не друкує в чат чи логи.
- Адреса: `https://alphacrmleadgen.vercel.app` — у налаштуваннях обгортки `crm-alpha`, окремо від першої CRM.

### 2. Окрема обгортка `crm-alpha` (не змішувати з `crm` першої CRM)

- Ті самі правила, що й для marketing-crm-spec: таймаут 10 с, 3 повтори на мережеві помилки і 5xx, на 4xx — без повторів.
- `X-Acting-Telegram-Id` ставить обгортка, а не модель: це id того, хто натиснув або написав.
- Для кнопок додавайте `Idempotency-Key: <evt_id>:<кнопка>`. Подвійне натискання тоді нічого не зробить двічі.

Команди:

```
crm-alpha claim [limit]           → POST /api/bot/outbox/claim?limit=
crm-alpha ack <json>              → POST /api/bot/outbox/ack
crm-alpha lead <ref>              → GET  /api/bot/leads/{ref}
crm-alpha find <q>                → GET  /api/bot/leads?q=
crm-alpha patch <ref> <json>      → PATCH /api/bot/leads/{ref}   (спершу з "dryRun": true)
crm-alpha comment <ref> <text>    → POST /api/bot/leads/{ref}/comments
crm-alpha stage <ref> <stage>     → POST /api/bot/leads/{ref}/stage
crm-alpha task <ref> <title> [dueAt] → POST /api/bot/leads/{ref}/tasks
crm-alpha meeting <ref> <ISO>     → PUT  /api/bot/leads/{ref}/meeting
crm-alpha queue | plan | users    → GET  /api/bot/calls/queue | /api/bot/plan | /api/bot/users
crm-alpha press <button> <ref|id> [json] → дія кнопки (таблиця в п. 4)
```

### 3. `crm-poll` для AlphaDigital — щохвилини

Цикл: `claim` → показати кожну подію → `ack` з `results: [{ id, ok, error? }]`.

Правила:
- **Тиха пора й час.** Бот їх не рахує: CRM видає подію тоді, коли її час настав.
- **Помилка доставки.** Якщо Telegram не прийняв повідомлення, шліть `ok:false` з текстом помилки. CRM повторить через 1, 5 і 30 хв.
- **Розмітка.** Нижче шаблони; дужки `{…}` — поля події. Телефони беріть у `<code>…</code>`, щоб їх можна було скопіювати.

**`lead.new`**
```
🆕 Новий лід {lead.code}
Звідки: {lead.from}
Імʼя: {lead.name}
Телефон: <code>{lead.phone}</code>
[Відкрити в CRM → lead.url]
```

**`lead.repeat`**
```
🔁 Повторна заявка до ліда {lead.code} ({lead.name})
Звідки: {request.from} · {request.name} · <code>{request.phone}</code>
[Відкрити в CRM → lead.url]
```

**`meeting.reminder`** — за `offset`:
- `120` → «через 2 год»
- `60` → «через 1 год»
- `30` / `10` → «через {offset} хв»
- `0` → «починається»

```
📅 Зустріч {через …} · {meeting.atLocal:HH:MM} (Київ {meeting.atKyiv})
{lead.code} · {lead.name}
```
Кнопки:
- при `120`: «Памʼятаю» (`remembered`), «Додати в календар» (посилання `calendar.google`), «.ics» (посилання `calendar.ics`, якщо не `null`), «Картка» (`open`);
- при `0`: «Я на зустрічі» (`meeting_inprogress`), «Провів» (`meeting_held`), «Перенести» (`meeting_reschedule`), «Не відбулась» (`meeting_missed`), «Картка» (`open`);
- для інших `offset`: лише «Картка».

**`meeting.confirm_client`**
```
✉️ Закинь клієнту: {lead.code} · {lead.name} (зустріч о {meeting.atLocal:HH:MM})
Телефон: <code>{lead.phone}</code>
<code>{clientText}</code>
```

**`task.due`**
```
✅ Задача {when=morning: «сьогодні» (+ «о {task.dueAtLocal:HH:MM}», якщо є час) | before30: «через 30 хв · {HH:MM}»}
{task.title}
{task.lead ? task.lead.code · task.lead.name}
```
Кнопки: «Зроблено» (`done`), «Перенести на завтра» (`postpone_tomorrow`), «Картка» (`open` → `task.url`).

**`task.auto_push`**
```
📌 Створено «Запушити» на {task.dueAtLocal} — {lead.code} · {lead.name} (стадія «{stage.label}»)
```
Кнопки ті самі, що в `task.due`.

**`morning.plan`**
```
☀️ План на {day:DD.MM}
Зустрічі: • {atLocal:HH:MM} (Київ {atKyiv}) — {code} · {name} …   (або «немає»)
Задачі:   • {dueAtLocal:HH:MM} {title} ({lead.code}) …             (або «немає»)
Кому дзвонити ({queue.length}):
1. {lead.code} {lead.name} · {stage.label} · {agreedAtLocal ? «домовились о HH:MM» : idleDays ? «{idleDays} дн без дії» : «сьогодні»} · <code>{lead.phone}</code>
   ↳ {template}
… (перші 15, далі «ще N — /next»)
⚠️ «Передоплата отримана» понад {prepaymentDays} дн: {lead.code} ({idleDays} дн), …
```
Кнопка «По одному» (`calls_next`).

**`calls.next`**
```
📞 {contact.lead.code} {contact.lead.name} · {contact.stage.label} · <code>{contact.lead.phone}</code>
↳ {contact.template}
(у черзі ще {left − 1})
```
Кнопки: «Подзвонив» (`called`), «Не відповів» (`no_answer`), «Пропустити» (`skip`), «Пізніше» (`later`), «Картка». Якщо `contact` = `null`, пишіть «Черга на сьогодні порожня 🎉».

**`digest.batch`**
```
📬 {count} подій: ліди {counts.leads}, задачі {counts.tasks}, зустрічі {counts.meetings}
• {items[i].code} {items[i].title} …
```
Кнопки: посилання з `links`.

**Тестовий режим** (`testFor` є): додайте на початок рядок `🧪 для {testFor.name} ({testFor.role}):`. Кнопки — лише «Картка».

### 4. Кнопки → виклики

Усі дії робляться з `X-Acting-Telegram-Id` того, хто натиснув.

| Кнопка | Виклик | Тіло |
|---|---|---|
| `done` | `POST /api/bot/tasks/{task.id}/done` | — |
| `postpone_tomorrow` | `POST /api/bot/tasks/{task.id}/postpone` | — |
| `remembered` | `POST /api/bot/meetings/{lead.number}/remembered` | — |
| `meeting_inprogress` | `POST /api/bot/meetings/{lead.number}/inprogress` | — |
| `meeting_held` | `POST /api/bot/meetings/{lead.number}/held` | — |
| `meeting_reschedule` | Спершу спитати «+1 год / завтра в цей час / інший час». Потім `POST /api/bot/meetings/{lead.number}/reschedule` | `{ "to": ISO }` |
| `meeting_missed` | `POST /api/bot/meetings/{lead.number}/missed` | — |
| `called` | `POST /api/bot/leads/{lead.id}/touch` | `{ "result": "called" }` |
| `no_answer` | `POST /api/bot/leads/{lead.id}/touch` | `{ "result": "no_answer" }` |
| `skip` / `later` | `POST /api/bot/calls/next` | `{ "leadId": "…", "action": "skip" \| "later" }` |
| `calls_next` | `POST /api/bot/calls/next` | `{}` |

Відповіді `touch` і `calls/next` містять `next`: одразу покажіть його за шаблоном `calls.next`.

Як реагувати на помилки:
- **403 `scope_denied` / `forbidden`:** показати `error`.
- **403 `test_mode`:** «Тестовий режим: діяти може лише власник».
- **409:** показати `error` («Задачу вже виконано» тощо) і прибрати кнопки з повідомлення.

### 5. Голос → поля

Власник диктує, наприклад: «у #812 структура: головна, послуги, контакти; мови українська й англійська; сума 1500».

1. Знайти лід: `find`, або одразу `lead #812`.
2. Скласти `fields`: `siteStructure`, `languages`, `amount`. Список полів є в `editableFields` картки.
3. `PATCH … { fields, "dryRun": true }` → показати `would` і спитати «Записати?».
4. «Так» → той самий виклик без `dryRun`.

Стадію задавайте точною назвою або id; на помилку відповідь містить список наявних стадій.

## Тестовий режим

- Увімкнено за замовчуванням (Налаштування → Бот).
- Події для інших людей приходять власнику з `testFor`.
- Запити від імені не-власника повертають `403 test_mode`.
- Вимикає власник, коли все перевірено.

## Демо-сутності

Створює власник:
```
npx tsx --tsconfig tsconfig.json scripts/bot-demo.ts --apply
```
Скрипт створює лід «ДЕМО · бот» (+380 99 000 00 00) і задачу «ДЕМО: задача бота» на завтра, і друкує `#N` та `T-…`. Їх можна змінювати як завгодно: стадії, поля, коментарі, кнопки.

Прибрати: `scripts/bot-demo.ts --remove --apply`. Видаляється лише лід із позначкою `botDemo` і його задачі «ДЕМО:».

## Як перевірити, що все працює

1. `GET /api/bot/openapi.json` з токеном → 200; без токена → 401.
2. `GET /api/bot/users` → у списку є власник `717526393`.
3. `crm-alpha lead <демо #N>` → картка; `crm-alpha patch <N> '{"fields":{"niche":"тест"},"dryRun":true}'` → `would`, у CRM нічого не змінилось.
4. Увімкнути події (Налаштування → Бот → «Події»). Створити тестову заявку → наступний `claim` віддає `lead.new`. Після `ack` подія не приходить удруге.
5. Натиснути «Зроблено» на `task.due` демо-задачі → 200; натиснути ще раз → 409 «Задачу вже виконано».
