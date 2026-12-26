# Месенджери для CRM — каркас коду

Підключення Telegram, WhatsApp, Instagram і Viber до CRM та переписка з клієнтом у його картці. Даних, ключів і реальних адрес у пакеті немає.

| Папка | Що це |
|---|---|
| `crm/` | Частина для самої CRM: таблиці, API, вікно чату, сторінки «Повідомлення» і «Месенджери». Next.js + Prisma + PostgreSQL |
| `worker/` | Окремий сервіс, що тримає вхід в акаунти месенджерів. Node.js, для Instagram — Python |

CRM ніколи не звертається до месенджерів сама. Сервіс кожні кілька секунд опитує `POST /api/chat/worker/sync`: віддає нові повідомлення, забирає чергу на відправку.

## Запуск для ознайомлення

Потрібні Node.js 22 і PostgreSQL.

```bash
cd crm && npm install && cp .env.example .env   # заповніть DATABASE_URL, AUTH_SECRET, CHAT_WORKER_SECRET
npx prisma generate && npx prisma db push
```

Відкрийте базу (`npx prisma studio`) і додайте в `User` рядок із `role = 'admin'` та один `Deal` з ніком чи телефоном тестового співрозмовника. `id` користувача впишіть у `DEV_USER_ID`, далі `npm run dev`.

```bash
cd worker && npm install && cp .env.example .env   # CRM_URL і той самий CHAT_WORKER_SECRET
node worker.mjs                                    # має з'явитись «зв'язок із CRM є»
```

Відкрийте `/settings/messengers` → «+ Акаунт».

## Інтеграція у свою CRM

1. Перенесіть у свою схему моделі з розділу 2 файлу `crm/prisma/schema.prisma`. Моделі `User`, `Contact`, `Deal`, `DealContact` — лише приклад, замініть їх своїми.
2. Перепишіть `crm/src/lib/crm-adapter.ts`: вхід, права, створення клієнта, події. **Поки `getAccess()` не підключено до вашої авторизації, у продакшні всі маршрути відповідають 401.**
3. Підправте запити до `deal` / `contact` у `chat.ts`, `deal-people.ts`, `chat-send.ts`, `phone-search.ts`, `api/chat/deal/*`, `api/chat/conversations`, `api/chat/worker/sync` (є сирий SQL із назвами таблиць).
4. Вставте `<ChatPanel dealId={id} title={name} />` у картку клієнта. Стилі `mk-*` — у `globals.css`.

## Сервіс на сервері

Потрібен завжди ввімкнений Linux-сервер (не serverless). Вхідні порти не потрібні. Приклад `/etc/systemd/system/crm-messenger.service`:

```ini
[Unit]
Description=CRM messenger worker
After=network-online.target

[Service]
WorkingDirectory=/opt/crm-messenger
ExecStart=/usr/bin/node --max-old-space-size=1536 worker.mjs
Restart=always
RestartSec=5
User=messenger

[Install]
WantedBy=multi-user.target
```

`Restart=always` обов'язковий: сервіс сам перезапускається вночі та коли зависає. Одночасно має працювати лише один екземпляр.

### Що потрібно кожному каналу

- **Telegram** — `api_id` та `api_hash` з my.telegram.org (вводяться в CRM). Вхід QR-кодом або кодом із застосунку.
- **WhatsApp** — нічого додатково, вхід QR-кодом.
- **Instagram** — `python3 -m venv ig-venv && ./ig-venv/bin/pip install instagrapi Pillow requests`. Вхід паролем або `sessionid`; у те саме поле можна вставити адресу проксі.
- **Viber** — програма Viber для Linux у `/opt/viber` і пакети `xvfb xdotool xclip x11-apps netpbm sqlite3 dbus python3-dbus python3-gi tesseract-ocr tesseract-ocr-ukr tesseract-ocr-rus`. Найскладніший канал: працює через екран програми. Лише текст, до 40 повідомлень на добу.

## Безпека

- `worker/data/` містить ключі входу: хто має ці файли, має доступ до акаунтів. Не кладіть у git, обмежте права, копіюйте лише в захищене місце.
- `CHAT_WORKER_SECRET` і `AUTH_SECRET` — різні випадкові рядки. Після зміни `AUTH_SECRET` ключі Telegram треба ввести знову.

## Ризики

Це підключення особистих акаунтів через неофіційні бібліотеки (офіційний протокол лише в Telegram). WhatsApp, Instagram і Viber можуть обмежити або заблокувати акаунт. Не робіть масових розсилок, починайте з окремого номера. Для великих обсягів беріть офіційні WhatsApp Business Platform та Instagram Messaging API.
