# Автоматичний прийом лідів → CRM

Ліди з лід-форм Facebook/Instagram (і будь-яких інших форм) потрапляють у CRM самі, без ручного вводу.

Є два шляхи, вони працюють разом:

1. **Вебхук** — лід з'являється в CRM одразу після заявки.
2. **Аркуш «FB ліди → CRM»** — страховка. Під час щоденного оновлення (або «Налаштування → Оновити всі звіти») CRM створює ліди з аркуша, яких у неї ще немає. Створюються тільки ліди з `created_time` від 10.12.2026; старіші рядки лише прив'язуються до наявних лідів, як і раніше.

Дублів не буде:

- той самий `site_lead_id` (заявка сайту) удруге нічого не створює — перевіряється першим;
- той самий `meta_lead_id` (`leadgen_id`) удруге нічого не створює;
- той самий телефон протягом 30 днів додає в історію наявного ліда нотатку «Повторна заявка» замість нового ліда.

## Вебхук

```
POST https://alphacrmleadgen.vercel.app/api/leads/intake
Header: x-webhook-secret: <LEAD_WEBHOOK_SECRET>
```

Якщо сервіс не вміє додавати заголовки, секрет можна передати параметром: `…/api/leads/intake?key=<LEAD_WEBHOOK_SECRET>`.

Ключів два, підходить будь-який: `LEAD_WEBHOOK_SECRET` — для сайту, `LEAD_WEBHOOK_SECRET_META` — для локального поллера лідів Meta (`scripts/fb_leads_to_crm.py`, бере його з `.env.local`). Обидва зберігаються у Vercel → Production; ключ поллера ще й локально в `.env.local`. Нікому не пересилай їх. Якщо витече один, міняється лише він.

Тіло — JSON або форма (`x-www-form-urlencoded`). Назви полів можна писати англійською або українською, регістр не важливий.

| Поле | Синоніми | Куди в CRM |
|---|---|---|
| `name` | `full_name`, `first_name` + `last_name`, `ім'я` | Ім'я |
| `phone` | `phone_number`, `tel`, `телефон` | Телефон |
| `email` | | Email |
| `source` | | Джерело. Якщо не передано: є `gclid` або `utm_source=google` → «Контекст», інакше «Таргет» |
| `campaign_name` | `campaign` | Деталі джерела (назва кампанії). Якщо назви немає, CRM підставить кампанію за `campaign_id` |
| `campaign_id`, `adset_id`, `ad_id` | | Технічні поля → звіт по оголошеннях |
| `meta_lead_id` | `leadgen_id`, `lead_id` | ID ліда **Facebook**, технічне поле, захист від дублів (ID заявки сайту — лише `site_lead_id`) |
| `form_id`, `platform` | | Технічні поля (`fb_form_id`, `fb_platform`) |
| `created_time` | `created_at`, `timestamp` | Дата й час заявки. Якщо не передано, береться момент отримання |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `gclid`, `fbclid`, `page_url` | | Технічні поля |
| `site_lead_id` | | ID заявки сайту (той самий, що параметр `lead_id` події `success_send_form` у GA4). Повтор того самого `site_lead_id` — той самий лід, нового не створює |
| `lead_date` + `lead_time` | | Дата `YYYY-MM-DD` і час `HH:mm` заявки **за Києвом**. Якщо обидва коректні, мають перевагу над `created_time` |
| `gbraid`, `wbraid`, `campaignid`, `adgroupid`, `keyword`, `matchtype`, `landing_page`, `referrer`, `ga_client_id` | | Технічні поля з сайту (Google Ads / GA4). `gbraid` / `wbraid` без `source` → «Контекст» |
| будь-які інші поля (відповіді у формі) | | Коментар ліда: `питання: відповідь` |

Підтримується й формат Meta: `field_data: [{ "name": "full_name", "values": ["…"] }]`.

Відповідь:

- `201 { created: true, number }` — створено новий лід;
- `200 { created: false, reason: "site" | "meta" | "phone" }` — це дубль або повторна заявка;
- `401` — неправильний секрет;
- `422` — немає ні телефону, ні email, ні імені.

Новий лід стає на першу стадію першої воронки. На нього ставляться автозадачі стадії, а в Telegram-чат CRM приходить повідомлення «Новий лід #N».

### Make (рекомендовано) / Zapier

1. Тригер **Facebook Lead Ads → Watch Leads** (Zapier: *New Lead*). Вибери сторінку й форму (або всі форми).
2. Дія **HTTP → Make a request** (Zapier: *Webhooks → POST*):
   - URL — адреса вебхука вище;
   - метод `POST`;
   - заголовок `x-webhook-secret`;
   - тип тіла JSON;
   - поля: `full_name`, `phone_number`, `email`, `campaign_name`, `campaign_id`, `adset_id`, `ad_id`, `leadgen_id` (ID ліда), `form_id`, `platform`, `created_time`, а також усі питання форми як є.
3. Увімкни сценарій. Перевір: залиш тестову заявку через [Lead Ads Testing Tool](https://developers.facebook.com/tools/lead-ads-testing). Лід має з'явитися в CRM за кілька секунд.

### Форма на сайті (Контекст)

Форма сайту може слати заявку на той самий вебхук і передавати `source: "Контекст"`, `gclid` та `utm_*` зі сторінки, а також `page_url`. Тоді в ліда будуть точні дата й час заявки та gclid для зведення з Google Analytics / Google Ads.

## Технічні поля в картці ліда

Блок «Технічне» внизу картки (згорнутий):

- **Дата заявки** (`lead_date`, `YYYY-MM-DD`) і **Час заявки** (`lead_time`, `HH:mm`) — за Києвом. Їх можна змінити вручну, якщо лід внесли пізніше, ніж він прийшов.
- Звідки прийшов лід: вручну / вебхук / таблиця FB.
- ID кампанії, групи, оголошення й форми, UTM, gclid, fbclid, сторінка.

Дата й час проставляються самі для кожного нового ліда (і вручну створеного теж — момент створення). По них CRM зводить ліди з GA4 і Facebook по днях і годинах.
