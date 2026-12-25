# Воркери CRM на VPS

Зараз обидва воркери працюють на Mac. Сервіс месенджерів (`messenger-kit/worker`) тримає сесії Telegram і WhatsApp, voice-worker розпізнає записи розмов. Ця інструкція описує, як перенести їх на VPS, щоб вони не залежали від того, чи ввімкнений Mac. **Поки що нічого не купуємо й не запускаємо.** Документ потрібен на майбутнє.

## Що переносити

| Воркер | На VPS? | Чому |
|---|---|---|
| Месенджери (`crm-messenger`) | **Так, першим** | Він має працювати 24/7. Коли Mac спить, повідомлення клієнтів приходять із запізненням. Потрібно 1 vCPU і 1–2 ГБ RAM, вистачить найдешевшого VPS. |
| Розпізнавання (`crm-voice`) | Краще лишити на Mac | На CPU whisper повільний: на 4 vCPU модель `large-v3-turbo` розпізнає приблизно в реальному часі, а M1 Pro робить це в 12 разів швидше. До того ж браузер має надсилати аудіо на VPS через HTTPS, а для цього потрібні домен і проксі (крок 5). |

## Вимоги до VPS

- Ubuntu 24.04 / 22.04 або Debian 12. Доступ через SSH за ключем, вхід за паролем вимкнений.
- Для месенджерів: 1 vCPU, 1 ГБ RAM (краще 2), 10 ГБ диска.
- Для voice: від 4 vCPU, 8 ГБ RAM, 5 ГБ диска під модель і збірку. Модель `medium` або `small` швидша, але точність на українській нижча.
- Сервер у ЄС (Польща / Німеччина), ближче до Telegram DC2 і WhatsApp.

## 1. Встановлення

```sh
git clone <репозиторій CRM> ~/crm && cd ~/crm
scripts/worker-vps-install.sh --dry-run --messenger      # подивитися всі кроки, нічого не змінюючи
sudo scripts/worker-vps-install.sh --messenger           # або --messenger --voice [--model medium] [--ufw]
```

Що робить скрипт:

- **Оновлення безпеки.** Вмикає `unattended-upgrades`: оновлення безпеки ставляться щодня, без автоматичного перезавантаження (`/etc/apt/apt.conf.d/20auto-upgrades`, `52crm-unattended`). Перезавантаження робіть самі, раз на кілька тижнів, бо після нього месенджери перепідключаються приблизно хвилину.
- **Node.js 22** з офіційного репозиторію NodeSource (ключ підписаний). Ставиться, лише якщо в системі немає Node 20+.
- **Окремі системні користувачі** `crm-messenger` і `crm-voice`, без shell і без входу.
- **Код** лежить у `/opt/crm-messenger` і `/opt/crm-voice`. Власник — root, сервіс код лише читає. `.env`, `data/`, сесії та логи з робочої копії не копіюються.
- **Дані** (сесії Telegram / WhatsApp, черга аудіо) лежать у `/var/lib/crm-messenger` і `/var/lib/crm-voice` з правами **700**, власник — користувач сервісу. Воркер створює файли з правами 600 (`UMask=0077`).
- **Секрети** зберігаються в `/etc/crm-messenger.env` і `/etc/crm-voice.env` (600, власник root). Скрипт створює ці файли з порожніми значеннями й ніколи їх не перезаписує. Секрети в командному рядку не передаються.
- **Один екземпляр.** systemd запускає кожен сервіс один раз, `flock --nonblock` не пропускає другий запуск, а самі воркери ведуть pid-файл у папці даних.
- **Обмеження systemd:** `ProtectSystem=strict` (писати можна лише в папку даних), `ProtectHome`, `PrivateTmp`, `PrivateDevices`, `NoNewPrivileges`, жодних capabilities, `MemoryMax`.
- **Брандмауер (`--ufw`)**: забороняє всі вхідні, крім SSH. Воркери лише ходять назовні до CRM, Telegram і WhatsApp. Якщо SSH слухає нестандартний порт, спершу відкрийте його: `ufw allow <порт>/tcp`.

Сервіси вмикаються, але **не запускаються**, доки не заповнено env-файли.

## 2. Секрети

```sh
sudo nano /etc/crm-messenger.env
```

- `CRM_URL`: адреса CRM без `/` в кінці.
- `CHAT_WORKER_SECRET`: той самий рядок, що у Vercel → Environment Variables. Новий можна згенерувати командою `openssl rand -hex 24`. Після заміни його треба оновити і у Vercel.
- `TG_API_ID`, `TG_API_HASH`: можна лишити порожніми, тоді CRM передасть їх сама (Налаштування → Месенджери).

Значення не друкувати, не надсилати в Telegram і не комітити.

## 3. Запуск і перевірка

```sh
sudo systemctl start crm-messenger
systemctl status crm-messenger
journalctl -u crm-messenger -f            # у журналі лише стани, без секретів і тексту повідомлень
```

У CRM → Налаштування → Месенджери має з'явитися зелений статус «Сервіс месенджерів на зв'язку.» (heartbeat не старший за 60 с).

## 4. Перенесення з Mac без подвійного запуску

Два екземпляри з тими самими сесіями конфліктують: Telegram розриває одну з них, WhatsApp виходить з акаунта.

1. На Mac зупиніть воркер: `launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.alphadigital.crm-messenger.plist`.
2. **Простіший варіант:** не переносьте сесії, а підключіть акаунти заново на VPS. Telegram і WhatsApp підключає **лише власник**: CRM → Налаштування → Месенджери → QR-код / код. Стару сесію на Mac видаліть у «Пристроях» Telegram / WhatsApp.
3. Якщо сесії все ж переносите: `scp -r data/` з Mac у `/var/lib/crm-messenger/`, потім `chown -R crm-messenger: /var/lib/crm-messenger && chmod 700 /var/lib/crm-messenger`. Копію на Mac видаліть.

## 5. Voice на VPS (лише якщо Mac більше не використовується)

Браузер надсилає аудіо **напряму** на воркер, а не в CRM і не у Vercel. Воркер слухає `127.0.0.1:3005`, тож на VPS потрібні:

1. **Домен або піддомен** (наприклад, `voice.<ваш домен>`) з A-записом на VPS.
2. **HTTPS-проксі.** Наприклад, Caddy зі `reverse_proxy 127.0.0.1:3005`: він сам отримує сертифікат Let's Encrypt. Порти 80 і 443 треба відкрити в `ufw`.
3. У `/etc/crm-voice.env`: `VOICE_ALLOWED_ORIGINS=<адреса CRM>`, `CRM_URL`, `VOICE_WORKER_SECRET`.
4. У Vercel: `VOICE_WORKER_URL=https://voice.<ваш домен>`, той самий `VOICE_WORKER_SECRET`, потім redeploy.
5. `sudo systemctl start crm-voice`. Перевірка: `curl -s http://127.0.0.1:3005/health` на VPS, потім пробний запис у картці тестового ліда.

Аудіо лежить лише в `/var/lib/crm-voice` (700) і видаляється після розпізнавання. Якщо розпізнати не вдалося, файл зберігається 24 год для «Повторити».

## Оновлення коду

```sh
cd ~/crm && git pull
sudo scripts/worker-vps-install.sh --messenger    # код оновлюється, env і дані лишаються
sudo systemctl restart crm-messenger
```

## Відкат

```sh
sudo systemctl disable --now crm-messenger crm-voice
sudo rm /etc/systemd/system/crm-messenger.service /etc/systemd/system/crm-voice.service && sudo systemctl daemon-reload
# дані й секрети — лише свідомо: sudo rm -rf /var/lib/crm-messenger /var/lib/crm-voice /etc/crm-*.env /opt/crm-* /opt/whisper.cpp
```

Після цього знову запустіть воркер на Mac: `messenger-kit/worker/install-launchd.sh`.
