# Bot API для AI-бота

Це HTTP API, через який окремий Claude-бот власника читає й змінює ліди CRM.
Видаляти через нього нічого не можна.
Кожна зміна пише LeadAction з `userId = "bot"`, а в історію ліда додається примітка з позначкою «AI-бот».

- База: `https://<домен CRM>/api/bot-api/v1`.
- Авторизація: заголовок `Authorization: Bearer $CRM_BOT_API_TOKEN`. Без нього або з неправильним токеном API відповідає `401`.
- Токен коротший за 16 символів не працює: API залишається закритим.
- Ліміт: 60 запитів на хвилину на всі інстанси разом. Понад ліміт API відповідає `429` із заголовком `Retry-After: 60`.
- `dryRun`: `?dryRun=true` або `"dryRun": true` у тілі. Відповідь каже, що змінилося б (`would`), і нічого не записує.
- Лід вказують як `#123` (у URL пишеться `%23123`), як `123` або як id.
- Час передають в ISO **із часовим поясом**, наприклад `2026-12-19T15:00:00+01:00`.
  Зберігається в UTC. Бот власника показує час у зоні власника (Setting `ownerTimeZone`, за замовчуванням Europe/Warsaw).

## Отримати токен
```bash
openssl rand -hex 32   # → Vercel → Settings → Environment Variables → CRM_BOT_API_TOKEN (Production), потім Redeploy
```
Той самий токен треба вписати в налаштування AI-бота. Нікуди більше його не копіюй.

## Ендпоінти

| Метод | Шлях | Що робить |
|---|---|---|
| GET | `/leads?q=…` | Пошук за імʼям, телефоном (від 5 цифр) або `#номером`, до 20 лідів |
| GET | `/leads/:ref` | Картка: поля, стадія, список стадій воронки, 10 останніх коментарів, відкриті задачі, зустріч, домовлений дзвінок |
| PATCH | `/leads/:ref` | `{ fields: {...} }` — поля картки (див. нижче) |
| POST | `/leads/:ref/comments` | `{ text }` — коментар у стрічку |
| POST | `/leads/:ref/stage` | `{ status, closeReason? }` — стадія. Логіка та сама, що в CRM: історія, автозадачі, LeadAction |
| POST | `/leads/:ref/tasks` | `{ title, deadline?, description? }` — задача |
| PUT | `/leads/:ref/meeting` | `{ at }` — створити або перенести зустріч («Дата і час КП»); `{ at: null }` скасовує її |
| GET | `/queue` | Черга дзвінків на сьогодні, у тому самому порядку, що в бота власника |
| GET | `/plan` | Ранковий план: зустрічі, задачі, черга, «Передоплата отримана» понад N днів |

Поля для PATCH: `name`, `projectName`, `phone`, `email`, `telegram`, `instagram`, `niche`, `geo`, `service`, `budget`, `siteWhen`, `amount`, `currency` (EUR / USD / UAH), `messenger`, `siteStructure`, `paymentSystem`, `projectDeadline`, `caseUrl`.
Стадію змінюють через `/stage`. Джерело через API не змінюється.

## Приклади
```bash
API=https://<домен CRM>/api/bot-api/v1
H="Authorization: Bearer $CRM_BOT_API_TOKEN"

curl -s -H "$H" "$API/leads?q=%23123"
curl -s -H "$H" "$API/leads/123"
curl -s -H "$H" -X POST "$API/leads/123/stage" -d '{"status":"PROPOSAL","dryRun":true}'
# → {"ok":true,"dryRun":true,"changed":true,"would":["Стадія: Новий лід → Комерційна пропозиція"],…}
curl -s -H "$H" -X POST "$API/leads/123/comments" -d '{"text":"Клієнт просить КП до пʼятниці"}'
curl -s -H "$H" -X POST "$API/leads/123/tasks" -d '{"title":"Надіслати КП","deadline":"2026-12-19T10:00:00+01:00"}'
curl -s -H "$H" -X PUT  "$API/leads/123/meeting" -d '{"at":"2026-12-19T15:00:00+01:00"}'
curl -s -H "$H" -X PATCH "$API/leads/123" -d '{"fields":{"niche":"барбершоп","amount":"1500","currency":"EUR"}}'
curl -s -H "$H" "$API/plan"
```

## Відповіді
- Зміна: `{ ok: true, dryRun, changed, would?, result? }`. Якщо змінювати нічого, буде `changed: false` (наприклад, лід уже на цій стадії).
- Помилка: `{ ok: false, error }` з кодом `400` або `404`.
- Проєкт («Операційка») через API не завершити: для цього в CRM потрібні посилання на кейс і оплати.
