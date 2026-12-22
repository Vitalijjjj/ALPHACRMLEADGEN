#!/usr/bin/env python3
"""Нові ліди з Facebook/Instagram-форм -> CRM (вебхук /api/leads/intake). Без Make / Zapier.

Запускається раз на хвилину через launchd (scripts/com.crm-alpha.fb-leads.plist).
Бере ВСІ лід-форми сторінки (нові форми підхоплюються самі), шле в CRM ліди, створені від START.
Дублів не буде: CRM сама відсіює повтор за ID ліда Facebook і за телефоном (30 днів).
Скрипт пам'ятає вже надіслані ID у ~/.crm-alpha-fb-leads/sent.json. Імена й телефони в лог не пишуться.
Якщо комп'ютер був вимкнений, після запуску скрипт сам дошле пропущене: Facebook зберігає ліди.

Налаштування (секрети тільки з файлів, у коді їх немає):
  APP_DM_TOKEN         — ~/gural-leads/txt.txt (той самий токен, що й для ліди -> Telegram)
  LEAD_WEBHOOK_SECRET_META — .env.local цього репозиторію (окремий ключ поллера; такий самий у Vercel). Ключ сайту LEAD_WEBHOOK_SECRET не використовується
  CRM_URL              — за замовчуванням https://alphacrmleadgen.vercel.app (можна змінити в .env.local: FB_LEADS_CRM_URL)

  python3 -I scripts/fb_leads_to_crm.py          # звичайний запуск
  python3 -I scripts/fb_leads_to_crm.py --dry    # показати, скільки лідів пішло б, нічого не слати
"""
import json, sys, urllib.parse, urllib.request, urllib.error
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HOME = Path.home()
DIR = HOME / ".crm-alpha-fb-leads"
STATE = DIR / "sent.json"
LOG = DIR / "log.txt"
TOKEN_FILE = HOME / "gural-leads" / "txt.txt"
PAGE = "824977654021460"
API = "https://graph.facebook.com/v23.0/"
NAME_KEYS = {"full_name", "Віталій"}  # form questions that hold the client's name
START = "2026-12-09T22:00:00+00:00"  # 10.12.2026 00:00 за Києвом: старіші ліди в CRM не створюються
MAX_PAGES = 5
FIELDS = "id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform,is_organic,field_data"


def log(msg):
    DIR.mkdir(exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(datetime.now().strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")


def kv(path):
    out = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def graph(path, params, tok):
    url = API + path + "?" + urllib.parse.urlencode(params)
    r = urllib.request.Request(url, headers={"Authorization": "Bearer " + tok})
    with urllib.request.urlopen(r, timeout=60) as f:
        return json.load(f)


def paged(path, params, tok):
    out = []
    for _ in range(MAX_PAGES):
        d = graph(path, params, tok)
        out += d.get("data", [])
        nxt = d.get("paging", {}).get("next")
        if not nxt:
            break
        q = urllib.parse.urlparse(nxt)
        path, params = q.path.split("/v23.0/", 1)[-1], dict(urllib.parse.parse_qsl(q.query))
        params.pop("access_token", None)
    return out


def parse_time(s):
    return datetime.fromisoformat(s.replace("+0000", "+00:00"))


def main():
    dry = "--dry" in sys.argv
    tok = kv(TOKEN_FILE).get("APP_DM_TOKEN")
    env = kv(REPO / ".env.local")
    secret = env.get("LEAD_WEBHOOK_SECRET_META")
    crm = env.get("FB_LEADS_CRM_URL", "https://alphacrmleadgen.vercel.app").rstrip("/")
    if not tok or not secret:
        log("немає APP_DM_TOKEN або LEAD_WEBHOOK_SECRET_META")
        return
    DIR.mkdir(exist_ok=True)
    sent = set(json.loads(STATE.read_text()).get("sent", [])) if STATE.exists() else set()
    try:
        pt = graph(PAGE, {"fields": "access_token"}, tok)["access_token"]
        forms = paged(PAGE + "/leadgen_forms", {"fields": "id,name,status", "limit": 100}, pt)
        labels, leads = {}, []
        for f in forms:
            # questions → {question key: {option key: label}}, so «за_місяць» comes as «За місяць»
            try:
                for q in graph(f["id"], {"fields": "questions"}, pt).get("questions", []):
                    if q.get("options"):
                        labels[q["key"]] = {o["key"]: o["value"] for o in q["options"]}
            except Exception:
                pass
            leads += paged(f["id"] + "/leads", {"fields": FIELDS, "limit": 100,
                                                "filtering": json.dumps([{"field": "time_created", "operator": "GREATER_THAN", "value": int(parse_time(START).timestamp())}])}, pt)
    except urllib.error.HTTPError as ex:
        log("Graph помилка " + str(ex.code) + " " + ex.read().decode(errors="ignore")[:200])
        return
    except Exception as ex:
        log("Graph помилка " + str(ex)[:200])
        return

    start = parse_time(START)
    todo = [l for l in sorted(leads, key=lambda x: x["created_time"]) if l["id"] not in sent and parse_time(l["created_time"]) >= start]
    if dry:
        print(f"форм {len(forms)}, лідів від START {len([l for l in leads if parse_time(l['created_time']) >= start])}, ще не надіслано {len(todo)}")
        return
    created = repeat = failed = 0
    for l in todo:
        body = {k: l.get(k) for k in ("created_time", "ad_id", "ad_name", "adset_id", "adset_name", "campaign_id", "campaign_name", "form_id", "platform") if l.get(k)}
        body["meta_lead_id"] = l["id"]
        body["source"] = "Таргет"
        body["notify"] = "0"  # the team already gets this lead in Telegram from leads_to_telegram.py
        for x in l.get("field_data", []):
            v = (x.get("values") or [""])[0]
            # the name question of «Форма без бабок» has the key «Віталій» — it is the client's name
            key = "full_name" if x["name"] in NAME_KEYS else x["name"]
            body[key] = labels.get(x["name"], {}).get(v, v)
        req = urllib.request.Request(crm + "/api/leads/intake", data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "x-webhook-secret": secret})
        try:
            with urllib.request.urlopen(req, timeout=30) as f:
                r = json.load(f)
            created += 1 if r.get("created") else 0
            repeat += 0 if r.get("created") else 1
            sent.add(l["id"])
        except urllib.error.HTTPError as ex:
            failed += 1
            log(f"CRM {ex.code} для ліда {l['id']}: {ex.read().decode(errors='ignore')[:150]}")
            if ex.code in (401, 404):
                break  # wrong secret / not deployed yet — try again next minute
            if ex.code == 422:
                sent.add(l["id"])  # empty lead — never accepted, don't retry
        except Exception as ex:
            failed += 1
            log(f"CRM недоступна: {str(ex)[:150]}")
            break
        STATE.write_text(json.dumps({"sent": sorted(sent)}))
    STATE.write_text(json.dumps({"sent": sorted(sent)}))
    if todo or failed:
        log(f"форм {len(forms)}, нових {len(todo)}: створено {created}, повторних {repeat}, помилок {failed}")


if __name__ == "__main__":
    main()
