#!/usr/bin/env python3
"""Місток до Instagram Direct для сервісу месенджерів CRM.

Запускається сервісом (worker.mjs) окремим процесом на кожен акаунт і спілкується з ним рядками JSON:
  сервіс → місток: {"cmd":"input","value":"…"} | {"cmd":"send","id","peer","username","text","file","mime"} | {"cmd":"edit","id","peer","externalId","text"} | {"cmd":"delete","id","peer","externalId"} | {"cmd":"logout"} | {"cmd":"stop"}
  місток → сервіс: {"ev":"need","kind":"password|code","hint"} | {"ev":"ready"} | {"ev":"message",…} | {"ev":"sent",…} | {"ev":"fail",…} | {"ev":"fatal","status","error"}
Пароль на диск не пишеться: зберігається лише сесія входу (data/ig-<id>.json).
"""
import json, os, queue, random, re, sys, threading, time, warnings
from urllib.parse import unquote
from pathlib import Path

warnings.filterwarnings("ignore")
from instagrapi import Client
from instagrapi import exceptions as ex

ACC_ID, USERNAME, DATA = sys.argv[1], sys.argv[2].lstrip("@").strip().lower(), Path(sys.argv[3])
SESSION = DATA / f"ig-{ACC_ID}.json"
CURSOR = DATA / f"ig-{ACC_ID}.cursor"
PROXYF = DATA / f"ig-{ACC_ID}.proxy"      # адреса проксі цього акаунта (вводиться в CRM у полі пароля)
DEVICEF = DATA / f"ig-{ACC_ID}.device.json"  # «телефон» акаунта: той самий при кожному повторному вході
HISTORYF = DATA / f"ig-{ACC_ID}.history"    # позначка: стару переписку вже дочитано
USERSF = DATA / f"ig-{ACC_ID}.users.json"   # нік → номер користувача, щоб не шукати його щоразу
# Опитування «Вхідних»: раз на хвилину вдень і вчетверо рідше вночі — часті однакові запити цілодобово виглядають як робот
POLL = max(30, int(os.environ.get("IG_POLL_SEC", "60")))
SEND_GAP = max(3, int(os.environ.get("IG_SEND_GAP_SEC", "8")))

out_lock = threading.Lock()
def emit(**kw):
    with out_lock:
        sys.stdout.write(json.dumps(kw, ensure_ascii=False) + "\n"); sys.stdout.flush()

cmds: "queue.Queue[dict]" = queue.Queue()
def reader():
    for line in sys.stdin:
        try: cmds.put(json.loads(line))
        except Exception: pass
    cmds.put({"cmd": "stop"})
threading.Thread(target=reader, daemon=True).start()

class Stop(Exception): pass
class Temporary(Exception): pass
ENDED = "Instagram завершив сеанс цього акаунта. Натисніть «Підключити знову» і вставте код сеансу (sessionid) з браузера. Щоб це траплялось рідше, підключіть для акаунта проксі — підказка є у вікні входу"

def ask(kind, hint):
    """Просить у адміністратора пароль або код (він вводить їх у CRM) і чекає відповіді."""
    emit(ev="need", kind=kind, hint=hint)
    while True:
        c = cmds.get()
        if c.get("cmd") == "input": return str(c.get("value", "")).strip()
        if c.get("cmd") in ("stop", "logout"): raise Stop()

def E(*names):
    """Класи помилок бібліотеки за назвами (у різних версіях набір відрізняється)."""
    return tuple(c for c in (getattr(ex, n, None) for n in names) if c)

CHECKPOINT = "Instagram обмежив цей акаунт і просить підтвердити, що це ви. Відкрийте Instagram на телефоні під цим акаунтом, пройдіть перевірку (або оскарження, якщо акаунт призупинено), зачекайте кілька годин і натисніть «Підключити знову» — код вводити не доведеться. До того часу з CRM з цього акаунта краще не писати"

def is_checkpoint(e):
    """Instagram вимагає перевірки акаунта або призупинив його — це не збій зв'язку і не завершений сеанс."""
    if isinstance(e, E("ChallengeRequired", "ChallengeError", "AccountSuspended", "CheckpointRequired", "ConsentRequired")): return True
    t = str(e).lower()
    return type(e).__name__ == "AccountSuspended" or "challenge_required" in t or "checkpoint" in t

def explain(e):
    if isinstance(e, Temporary): return str(e)
    if is_checkpoint(e): return CHECKPOINT
    if isinstance(e, E("BadPassword")): return "Instagram не прийняв пароль"
    if isinstance(e, E("UserNotFound")): return "Instagram не знає такого акаунта — перевірте нік"
    if isinstance(e, E("ClientNeedsUpgradeError")) or "out of date" in str(e): return "Instagram відхилив вхід як «застарілий застосунок». Так він відповідає на вхід паролем із сервера. Натисніть «Підключити знову» і замість пароля вставте код сеансу (sessionid) з браузера"
    if isinstance(e, E("ChallengeRequired", "ChallengeError")): return "Instagram просить підтвердити вхід. Відкрийте Instagram на телефоні, підтвердіть «Це я», потім натисніть «Підключити знову»"
    if isinstance(e, E("LoginRequired", "ClientLoginRequired")): return "Instagram завершив сеанс. Натисніть «Підключити знову» і введіть пароль"
    if isinstance(e, E("FeedbackRequired")): return "Instagram тимчасово обмежив дії з цього акаунта (захист від розсилок). Зачекайте кілька годин"
    if isinstance(e, E("PleaseWaitFewMinutes", "RateLimitError")): return "Instagram просить зачекати кілька хвилин"
    if isinstance(e, E("ProxyAddressIsBlocked", "SentryBlock")): return "Instagram блокує адресу сервера. Потрібен проксі (IG_PROXY у налаштуваннях сервісу)"
    if isinstance(e, E("TwoFactorRequired")): return "Потрібен код двоетапної перевірки"
    return f"Помилка Instagram: {str(e)[:200] or type(e).__name__}"

cl = Client()
cl.delay_range = [1, 3]

def kyiv_offset():
    try:
        from zoneinfo import ZoneInfo
        from datetime import datetime
        return int(datetime.now(ZoneInfo("Europe/Kyiv")).utcoffset().total_seconds())
    except Exception:
        return 7200

def night():
    h = (time.gmtime(time.time() + kyiv_offset()).tm_hour)
    return h < 7

def current_proxy():
    try:
        v = PROXYF.read_text().strip()
        if v: return v
    except Exception: pass
    return os.environ.get("IG_PROXY") or None

def apply_proxy():
    p = current_proxy()
    if p:
        try: cl.set_proxy(p)
        except Exception: pass
apply_proxy()

PROXY_RE = re.compile(r"^(https?|socks5h?)://\S+$", re.I)
def try_proxy(url):
    """Перевіряє проксі й зберігає його. Повертає підказку для адміністратора."""
    import requests
    try:
        r = requests.get("https://ipinfo.io/json", proxies={"http": url, "https": url}, timeout=20)
        info = r.json() if r.ok else {}
    except Exception as e:
        return False, f"Проксі не відповідає ({type(e).__name__}). Перевірте адресу, логін і пароль проксі та вставте ще раз — або введіть пароль від Instagram, щоб продовжити без проксі"
    PROXYF.write_text(url); os.chmod(PROXYF, 0o600)
    apply_proxy()
    country = str(info.get("country") or "?")
    org = str(info.get("org") or "")
    hosting = bool(re.search(r"hetzner|ovh|digitalocean|amazon|google|microsoft|contabo|hosting|datacenter|server|cloud|vultr|linode", org, re.I))
    note = f"Проксі збережено: вихід через {country}{' — ' + org if org else ''}."
    if hosting: note += " Схоже, це серверна адреса — Instagram таким довіряє мало, краще мобільний або домашній проксі."
    elif country != "UA": note += " Краще, щоб країна проксі збігалася з країною, де зазвичай користуються акаунтом."
    return True, note

def remember_device():
    """Запам'ятовує «телефон» акаунта, щоб після повторного входу Instagram бачив той самий пристрій, а не новий."""
    try:
        st = cl.get_settings()
        if st.get("uuids") and st.get("device_settings"):
            DEVICEF.write_text(json.dumps({"uuids": st["uuids"], "device_settings": st["device_settings"]})); os.chmod(DEVICEF, 0o600)
    except Exception: pass

def fresh_identity():
    """Перед новим входом: той самий пристрій, що й раніше, та українські мова, країна й час (а не стандартні американські)."""
    base = {"country": "UA", "country_code": 380, "locale": "uk_UA", "timezone_offset": kyiv_offset()}
    try:
        d = json.loads(DEVICEF.read_text())
        if isinstance(d.get("uuids"), dict) and isinstance(d.get("device_settings"), dict):
            base["uuids"] = d["uuids"]; base["device_settings"] = d["device_settings"]
    except Exception: pass
    cl.set_settings(base)
    apply_proxy()
cl.challenge_code_handler = lambda username, choice: ask("code", "Instagram надіслав код підтвердження на пошту або телефон акаунта — введіть його")

def save():
    try:
        cl.dump_settings(SESSION); os.chmod(SESSION, 0o600)
    except Exception: pass

def pause(sec):
    """Чекає, не пропускаючи команду зупинки."""
    try: c = cmds.get(timeout=sec)
    except queue.Empty: return
    if c.get("cmd") in ("stop", "logout"): raise Stop()

def forget_session():
    try: SESSION.unlink()
    except Exception: pass
    fresh_identity()

def restore():
    """Відновлює збережений вхід. True — вхід діє; False — сеансу більше немає, потрібен пароль або код сеансу.
    Збережений вхід стираємо лише тоді, коли Instagram сам сказав, що сеанс завершено. Тимчасовий збій
    (мережа, «зачекайте кілька хвилин», одночасний старт кількох акаунтів) — не привід просити код заново."""
    try:
        cl.load_settings(SESSION)
    except Exception:
        forget_session(); return False          # файл пошкоджено
    apply_proxy()
    if not DEVICEF.exists(): remember_device()
    last = None
    for attempt in range(4):
        try:
            cl.account_info()
            return True
        except E("LoginRequired", "ClientLoginRequired"):
            forget_session(); return False
        except E("ChallengeRequired", "ChallengeError"):
            raise                                 # підтвердження «Це я» в телефоні; вхід лишається збереженим
        except Exception as e:
            if is_checkpoint(e): raise            # акаунт на перевірці: повторювати запити не можна, вхід лишається збереженим
            last = e
            emit(ev="log", text=f"збережений вхід поки не перевірено (спроба {attempt + 1} з 4): {type(e).__name__} {str(e)[:120]}")
            if attempt < 3: pause(15 * (attempt + 1))
    raise Temporary(f"Instagram зараз не відповідає ({type(last).__name__}). Збережений вхід не втрачено — натисніть «Підключити знову» за кілька хвилин, код вводити не доведеться")

PROXY_TIP = "Щоб Instagram рідше скидав вхід, спершу можна вставити сюди адресу проксі у вигляді http://логін:пароль@адреса:порт (мобільний або домашній, бажано український)"

def login():
    if SESSION.exists() and restore(): return
    fresh_identity()
    hint = f"Введіть пароль від акаунта Instagram @{USERNAME}. Якщо пароль не проходить — вставте сюди код сеансу (sessionid) з браузера, де відкрито цей акаунт. " + (f"Вхід піде через збережений проксі; щоб прибрати його, введіть: без проксі" if PROXYF.exists() else PROXY_TIP)
    tries = 0
    while tries < 3:
        password = ask("password", hint)
        if not password: raise Stop()
        # У це саме поле можна дати адресу проксі — вона збережеться для акаунта, після чого знову попросимо пароль
        if PROXY_RE.match(password.strip()):
            ok, note = try_proxy(password.strip())
            hint = (note + f" Тепер введіть пароль від @{USERNAME} або код сеансу (sessionid)") if ok else note
            continue
        if password.strip().lower() in ("без проксі", "без прокси", "proxy off", "no proxy"):
            try: PROXYF.unlink()
            except Exception: pass
            try: cl.set_proxy(os.environ.get("IG_PROXY") or "")
            except Exception: pass
            hint = f"Проксі прибрано. Введіть пароль від @{USERNAME} або код сеансу (sessionid)"
            continue
        tries += 1
        # Замість пароля можна дати код сеансу з браузера (cookie «sessionid»): вхід із сервера паролем Instagram часто відхиляє
        sid = unquote(password.strip().strip('"'))
        if re.fullmatch(r"\d{5,}:[\w-]{8,}:\d+:[\w:-]{10,}", sid):
            try:
                cl.login_by_sessionid(sid)
            except Exception as e:
                emit(ev="log", text=f"вхід кодом сеансу: {type(e).__name__} {str(e)[:200]}")
                hint = "Код сеансу не підійшов або Instagram не приймає його з цієї адреси. Скопіюйте sessionid з браузера ще раз (не виходьте там з акаунта). " + ("" if current_proxy() else PROXY_TIP)
                fresh_identity()
                continue
            got = (getattr(cl, "username", "") or "").lower()
            if got and got != USERNAME.lower():
                fresh_identity()
                hint = f"Це код сеансу акаунта @{got}, а підключається @{USERNAME}. Вставте код із потрібного акаунта"
                continue
            return
        try:
            cl.login(USERNAME, password)
            return
        except E("ClientNeedsUpgradeError") as e:
            lj = cl.last_json if isinstance(cl.last_json, dict) else {}
            emit(ev="log", text=f"вхід паролем відхилено: {type(e).__name__} {str(e)[:160]} | {str({k: lj.get(k) for k in ('message', 'error_type', 'status', 'error_title') if k in lj})[:300]}")
            hint = "Instagram не пустив вхід паролем " + ("через цей проксі" if current_proxy() else "із серверної адреси") + ". Вставте сюди код сеансу (sessionid) з браузера, де відкрито цей акаунт, — інструкція нижче на сторінці. " + ("" if current_proxy() else PROXY_TIP)
        except E("BadPassword"):
            hint = "Пароль не підійшов. Введіть пароль від Instagram ще раз"
        except E("TwoFactorRequired"):
            for i in range(3):
                code = "".join(ch for ch in ask("code", "Введіть код двоетапної перевірки (із SMS або застосунку-автентифікатора)" if i == 0 else "Код не підійшов. Введіть новий код") if ch.isdigit())
                try:
                    cl.login(USERNAME, password, verification_code=code)
                    return
                except E("TwoFactorRequired", "BadCredentials", "BadPassword"):
                    continue
            raise
    raise ex.BadPassword("пароль не підійшов тричі")

def share_url(m):
    """Посилання на те, чим поділились у розмові (допис, Reels, сторіс, фото чи відео), і текст відповіді на сторіс — щоб у CRM це відкривалось."""
    try:
        for media, kind in ((m.media_share, "p"), (m.clip, "reel")):
            code = getattr(media, "code", None)
            if code: return f"https://www.instagram.com/{kind}/{code}/", ""
        for d, story in ((m.reel_share, True), (m.story_share, True), (m.felix_share, False)):
            if not isinstance(d, dict): continue
            md = d.get("media") or d.get("video") or {}
            said = str(d.get("text") or "") if d.get("type") != "reaction" else ""
            if not isinstance(md, dict): continue
            code = md.get("code"); user = (md.get("user") or {}).get("username"); pk = str(md.get("pk") or str(md.get("id") or "").split("_")[0])
            if story and user and pk.isdigit(): return f"https://www.instagram.com/stories/{user}/{pk}/", said
            if code: return f"https://www.instagram.com/p/{code}/", said
            if said: return "", said
        for x in ([m.xma_share] if m.xma_share else []) + list(m.generic_xma or []):
            u = str(getattr(x, "video_url", "") or "")
            if u.startswith("http"): return u, ""
        dm = m.media
        for attr in ("video_url", "thumbnail_url", "audio_url"):
            u = str(getattr(dm, attr, "") or "") if dm else ""
            if u.startswith("http"): return u, ""
    except Exception:
        pass
    return "", ""

def item_text(m):
    t = m.item_type or ""
    if t == "text": return m.text or ""
    if t == "link": return (m.link or {}).get("text", "") if isinstance(m.link, dict) else (m.text or "")
    if t == "like": return "❤️"
    if t in ("action_log", "video_call_event"): return ""
    if t == "placeholder": return "[повідомлення, яке видно лише в Instagram]"
    url, said = share_url(m)
    label = {"media": "[фото або відео]", "voice_media": "[голосове повідомлення]", "animated_media": "[GIF]", "raven_media": "[фото чи відео, що зникає]"}.get(t, "[допис або сторіс]" if "share" in t or t in ("clip", "xma", "generic_xma") else f"[{t}]")
    body = " ".join(x for x in (label, m.text or said or "") if x)
    return f"{body}\n{url}" if url else body + " — дивіться в Instagram"

PICS = {}

def poll(state):
    """Опитування «Вхідних». Після кожного запуску — дочитування того, що прийшло чи було написано поза CRM:
    звичайне (40 розмов по 20 повідомлень) або повне, коли акаунт підключено вперше (до 200 розмов, довгі розмови цілком, запити на листування)."""
    history = state.get("history", False)
    deep = history and state.get("deep", False)
    if history: threads = cl.direct_threads(amount=200 if deep else 40, thread_message_limit=20)
    else: threads = cl.direct_threads(amount=20, thread_message_limit=10)
    box = {"mx": state["cursor"], "old": 0, "seen": set()}

    def take(th, msgs, all_old=False):
        if th.is_group or not th.users: return
        u = th.users[0]
        # Адреса фото профілю вже є у відповіді про розмову — окремого запиту до Instagram не робимо
        pic = str(getattr(u, "profile_pic_url", "") or "")
        if pic.startswith("https://") and PICS.get(str(u.pk)) != pic:
            PICS[str(u.pk)] = pic
            emit(ev="avatar", peer=str(u.pk), url=pic)
        for m in sorted(msgs or [], key=lambda x: x.timestamp):
            ts = int(m.timestamp.timestamp() * 1_000_000)
            past = all_old or ts <= state["cursor"]
            if past and not history: continue
            if not all_old: box["mx"] = max(box["mx"], ts)
            mid = str(m.id)
            if mid in state["sent"] or mid in box["seen"]: continue
            box["seen"].add(mid)
            text = item_text(m)
            if not text: continue
            is_out = bool(m.is_sent_by_viewer) or str(m.user_id) == state["me"]
            emit(ev="message", externalId=mid, peer=str(u.pk), peerName=None if is_out else (u.full_name or u.username or None),
                 peerUsername=u.username, direction="out" if is_out else "in", text=text, at=m.timestamp.astimezone().isoformat(), **({"history": True} if past else {}))
            box["old"] += past

    for th in threads: take(th, th.messages)
    if history:
        extra = 0
        # Запити на листування (люди, які написали першими): лише як історія для вже відомих клієнтів
        try:
            for th in cl.direct_pending_inbox(amount=20): take(th, th.messages, all_old=True)
        except Exception as e:
            if is_checkpoint(e) or session_ended(e): raise
            emit(ev="log", text=f"запити на листування не прочитано: {type(e).__name__} {str(e)[:100]}")
        if deep:
            # Довгі розмови дочитуємо цілком, з паузами між запитами
            for th in [t for t in threads if not t.is_group and t.users and len(t.messages or []) >= 20][:25]:
                time.sleep(random.uniform(2, 5))
                try: take(th, cl.direct_messages(int(th.id), amount=150)); extra += 1
                except Exception as e:
                    if is_checkpoint(e) or session_ended(e): raise
                    emit(ev="log", text=f"розмову не дочитано: {type(e).__name__} {str(e)[:100]}")
        state["history"] = False; state["deep"] = False
        try: HISTORYF.write_text(str(int(time.time()))); os.chmod(HISTORYF, 0o600)
        except Exception: pass
        emit(ev="log", text=f"стару переписку дочитано ({'повністю' if deep else 'останнє'}): розмов {len(threads)}, довгих дочитано {extra}, повідомлень {box['old']}")
    if box["mx"] > state["cursor"]:
        state["cursor"] = box["mx"]
        try: CURSOR.write_text(str(box["mx"])); os.chmod(CURSOR, 0o600)
        except Exception: pass

def user_pk(username):
    """Номер користувача за ніком: лише через застосунковий інтерфейс (без запитів до сайту Instagram) і з пам'яттю."""
    try: known = json.loads(USERSF.read_text())
    except Exception: known = {}
    if isinstance(known, dict) and str(known.get(username, "")).isdigit(): return str(known[username])
    pk = None
    try: pk = str(cl.user_info_by_username_v1(username).pk)
    except E("UserNotFound"):
        # Прямий запит за ніком Instagram інколи відповідає «не знайдено» для наявних акаунтів — шукаємо так, як це робить вікно «Нове повідомлення»
        for find in (lambda: cl.direct_search(username), lambda: cl.search_users_v1(username, 10)):
            try:
                for u in find() or []:
                    if str(getattr(u, "username", "")).lower() == username: pk = str(u.pk); break
            except Exception as x:
                if session_ended(x): raise
            if pk: break
    if not pk: raise ValueError(f"Instagram не знайшов акаунт @{username}. Перевірте нік у картці")
    try:
        known = known if isinstance(known, dict) else {}
        known[username] = pk
        if len(known) > 5000: known = dict(list(known.items())[-4000:])
        USERSF.write_text(json.dumps(known)); os.chmod(USERSF, 0o600)
    except Exception: pass
    return pk

def session_ended(e):
    """Instagram сам завершив сеанс (а не тимчасовий збій)."""
    if isinstance(e, E("LoginRequired", "ClientLoginRequired")): return True
    t = str(e).lower()
    return "user_has_logged_out" in t or "login_required" in t or "logout_reason" in t

def send(c, state):
    wait = state["last_send"] + SEND_GAP - time.time()
    if wait > 0: time.sleep(wait)
    peer = str(c.get("peer") or "")
    if not peer.isdigit():
        username = str(c.get("username") or "").lstrip("@").strip().lower()
        if not username: raise ValueError("У клієнта не вказано Instagram")
        peer = user_pk(username)
    sent = None
    if c.get("file"):
        src = Path(c["file"])
        if c.get("mime") not in ("image/jpeg", "image/jpg"):
            # PNG і WebP Instagram не приймає — перетворюємо на JPG (прозоре тло стає білим)
            from PIL import Image
            im = Image.open(src).convert("RGBA")
            bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[3])
            src = src.with_suffix(".conv.jpg"); bg.save(src, "JPEG", quality=92)
        try: sent = cl.direct_send_photo(src, user_ids=[int(peer)])
        finally:
            if src != Path(c["file"]): src.unlink(missing_ok=True)
    if c.get("text"): sent = cl.direct_send(c["text"], user_ids=[int(peer)])
    state["last_send"] = time.time()
    mid = str(getattr(sent, "id", "") or f"crm-{c.get('id')}")
    state["sent"].add(mid)
    emit(ev="sent", id=c.get("id"), externalId=mid, peer=peer)

def delete(c, state):
    """Прибрати надіслане повідомлення у клієнта (як «Скасувати надсилання» в Instagram)."""
    peer, old = str(c.get("peer") or ""), str(c.get("externalId") or "")
    if not peer.isdigit() or not old.isdigit(): raise ValueError("це повідомлення видалити не можна")
    found = cl.direct_thread_by_participants([int(peer)])
    th = found.get("thread") if isinstance(found, dict) else None
    tid = str((th or {}).get("thread_id") or (found.get("thread_id") if isinstance(found, dict) else "") or "")
    if not tid.isdigit(): raise ValueError("розмову з клієнтом не знайдено в Instagram")
    if not cl.direct_message_delete(int(tid), int(old)): raise ValueError("Instagram не дав прибрати повідомлення")
    emit(ev="sent", id=c.get("id"), externalId=old, peer=peer)

def edit(c, state):
    """Instagram не дає змінити надіслане ззовні, тому «зміна» — це: прибрати старе повідомлення у клієнта й надіслати нове."""
    peer, old, text = str(c.get("peer") or ""), str(c.get("externalId") or ""), str(c.get("text") or "").strip()
    if not peer.isdigit() or not old.isdigit() or not text: raise ValueError("це повідомлення змінити не можна")
    wait = state["last_send"] + SEND_GAP - time.time()
    if wait > 0: time.sleep(wait)
    found = cl.direct_thread_by_participants([int(peer)])
    th = found.get("thread") if isinstance(found, dict) else None
    tid = str((th or {}).get("thread_id") or (found.get("thread_id") if isinstance(found, dict) else "") or "")
    if not tid.isdigit():
        emit(ev="log", text=f"зміна повідомлення: розмову не знайдено, поля відповіді: {sorted(found.keys())[:12] if isinstance(found, dict) else type(found).__name__}")
        raise ValueError("розмову з клієнтом не знайдено в Instagram")
    if not cl.direct_message_delete(int(tid), int(old)): raise ValueError("Instagram не дав прибрати старе повідомлення")
    time.sleep(random.uniform(1.5, 3))
    sent = None
    for attempt in (1, 2):
        try: sent = cl.direct_send(text, user_ids=[int(peer)]); break
        except Exception as e:
            if attempt == 2 or is_checkpoint(e) or session_ended(e):
                emit(ev="log", text=f"зміна повідомлення: старе прибрано, нове не надіслано: {type(e).__name__} {str(e)[:120]}")
                emit(ev="fail", id=c.get("id"), gone=True, error="старе повідомлення у клієнта прибрано, але нове Instagram не прийняв — надішліть текст ще раз")
                if is_checkpoint(e) or session_ended(e): raise
                return
            time.sleep(4)
    state["last_send"] = time.time()
    mid = str(getattr(sent, "id", "") or f"crm-{c.get('id')}")
    state["sent"].add(mid)
    emit(ev="sent", id=c.get("id"), externalId=mid, peer=peer)

def main():
    try:
        login()
    except Stop:
        return
    except Exception as e:
        emit(ev="fatal", status="error", error=explain(e)); return
    save(); remember_device()
    state = {"me": str(cl.user_id), "sent": set(), "last_send": 0.0, "cursor": 0}
    try: state["cursor"] = int(CURSOR.read_text())
    except Exception: state["cursor"] = int(time.time() * 1_000_000)   # лише нові повідомлення після підключення
    # Позначку зберігаємо одразу: інакше після перезапуску служби повідомлення, що прийшли за час простою, були б пропущені
    if not CURSOR.exists():
        try: CURSOR.write_text(str(state["cursor"])); os.chmod(CURSOR, 0o600)
        except Exception: pass
    state["history"] = True
    state["deep"] = not HISTORYF.exists()   # повне дочитування — один раз на акаунт
    emit(ev="ready", userId=state["me"])
    fails, next_poll = 0, time.time() + 3
    while True:
        try:
            c = cmds.get(timeout=max(0.2, min(2.0, next_poll - time.time())))
        except queue.Empty:
            c = None
        if c:
            if c.get("cmd") == "stop": save(); return
            if c.get("cmd") == "logout":
                try: cl.logout()
                except Exception: pass
                for f in (SESSION, CURSOR):
                    try: f.unlink()
                    except Exception: pass
                return
            if c.get("cmd") in ("send", "edit", "delete"):
                try: (edit if c.get("cmd") == "edit" else delete if c.get("cmd") == "delete" else send)(c, state)
                except ValueError as e: emit(ev="fail", id=c.get("id"), error=str(e))
                except Exception as e:
                    emit(ev="fail", id=c.get("id"), error=ENDED if session_ended(e) else explain(e))
                    if is_checkpoint(e):
                        emit(ev="log", text=f"акаунт на перевірці Instagram: {type(e).__name__} {str(e)[:120]}")
                        emit(ev="fatal", status="error", error=CHECKPOINT); return
                    if session_ended(e):
                        try: SESSION.unlink()
                        except Exception: pass
                        emit(ev="fatal", status="disabled", error=ENDED); return
        if time.time() >= next_poll:
            try:
                poll(state); fails = 0
                if random.random() < 0.1: save()
            except E("ChallengeRequired", "ChallengeError") as e:
                emit(ev="fatal", status="error", error=explain(e)); return
            except Exception as e:
                # Instagram завершив сеанс — раніше це губилось серед «тимчасових» збоїв, і акаунт висів «підключеним», нічого не отримуючи
                if session_ended(e):
                    try: SESSION.unlink()
                    except Exception: pass
                    emit(ev="log", text=f"сеанс завершено Instagram: {str(e)[:160]}")
                    emit(ev="fatal", status="disabled", error=ENDED); return
                # Акаунт на перевірці: зупиняємось, щоб повторними запитами не погіршити обмеження
                if is_checkpoint(e):
                    emit(ev="log", text=f"акаунт на перевірці Instagram: {type(e).__name__} {str(e)[:120]}")
                    emit(ev="fatal", status="error", error=CHECKPOINT); return
                fails += 1
                if fails == 3: emit(ev="log", text=f"«Вхідні» не читаються: {str(e)[:160]}")
            next_poll = time.time() + POLL * (4 if night() else 1) * min(1 + fails, 10) * random.uniform(0.75, 1.3)

if __name__ == "__main__":
    try: main()
    except Stop: pass
    except Exception as e:
        emit(ev="fatal", status="error", error=explain(e))
