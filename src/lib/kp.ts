// КП-презентація (commercial proposal) — pure part: settings, the required-data check, the slide model and the STATIC page.
// The page lives on the site (alphadigitalua.com/kp/<slug>) and must never contain or call the CRM: no CRM address, no lead id,
// no CRM field names. Facts come only from the lead's confirmed fields (AI analysis «Застосувати»), the lead itself and site data.
import SITE from "@/lib/kpSiteData.json";
import type { Analysis, KpDraft, PageBlock } from "@/lib/callAnalysis";

export type KpSettings = {
  stageId: string;           // the stage that publishes the КП (default «Комерційна пропозиція» = PROPOSAL)
  ttlDays: number;           // link lifetime, days
  siteUrl: string;           // public base of the site
  telegram: string;          // AlphaDigital contacts on slide 10 (empty → hidden)
  whatsapp: string;
  phone: string;
};
export const KP_SETTING_KEY = "kp";
export const DEFAULT_KP: KpSettings = {
  stageId: "PROPOSAL", ttlDays: 30, siteUrl: "https://www.alphadigitalua.com",
  telegram: "", whatsapp: "", phone: SITE.phone,
};
export function normalizeKp(raw: unknown): KpSettings {
  const r = raw && typeof raw === "object" ? (raw as Partial<KpSettings>) : {};
  const ttl = Math.round(Number(r.ttlDays));
  const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return {
    stageId: clean(r.stageId, 60) || DEFAULT_KP.stageId,
    ttlDays: Number.isFinite(ttl) && ttl >= 1 && ttl <= 365 ? ttl : DEFAULT_KP.ttlDays,
    siteUrl: /^https:\/\/[\w.-]+$/.test(clean(r.siteUrl)) ? clean(r.siteUrl) : DEFAULT_KP.siteUrl,
    telegram: /^[A-Za-z][\w]{3,31}$/.test(clean(r.telegram).replace(/^@/, "")) ? clean(r.telegram).replace(/^@/, "") : "",
    whatsapp: clean(r.whatsapp).replace(/\D/g, "").slice(0, 15),
    phone: clean(r.phone, 30) || DEFAULT_KP.phone,
  };
}

import { KP_LANGS, type KpLang } from "@/lib/kpLabels";
export { KP_LANGS, KP_LANG_LABEL, type KpLang } from "@/lib/kpLabels";
export const KP_LANG_FIELD = "kp_lang"; // customFields key of the lead («Мова КП»)
const isKpLang = (v: unknown): v is KpLang => typeof v === "string" && (KP_LANGS as string[]).includes(v);
/** the language of the site page the request came from: /pl/…, /en/…, /ru/… → that; the root (Ukrainian) or unknown → null */
export function siteLangOf(url: unknown): KpLang | null {
  if (typeof url !== "string" || !url.trim()) return null;
  let path = url.trim();
  try { path = new URL(path, "https://x.invalid").pathname; } catch { return null; }
  const m = /^\/(pl|en|ru|uk)(?:\/|$)/i.exec(path);
  return m ? (m[1].toLowerCase() as KpLang) : "uk";
}
/** «Мова КП» of a lead: the owner's choice → the language of the site page of the request → Ukrainian */
export function kpLangOf(customFields: unknown): { lang: KpLang; auto: boolean } {
  const cf = customFields && typeof customFields === "object" ? (customFields as Record<string, unknown>) : {};
  if (isKpLang(cf[KP_LANG_FIELD])) return { lang: cf[KP_LANG_FIELD] as KpLang, auto: false };
  return { lang: siteLangOf(cf.page_url) ?? siteLangOf(cf.landing_page) ?? "uk", auto: true };
}
export function parseKpLang(v: unknown): KpLang | null { return isKpLang(v) ? v : null; }
export type KpLead = {
  name: string; projectName?: string | null; amount?: number | null; currency?: string | null; service?: string | null;
  projectDeadline?: string | null; languages?: string | null; siteStructure?: string | null; niche?: string | null;
};
export type KpFacts = Partial<Pick<Analysis, "summary" | "needs" | "niche" | "siteType" | "pages" | "languages" | "deadline" | "nextStep" | "budget"> & { kpDraft: KpDraft }>;
export type KpInput = { slug: string; lead: KpLead; facts: KpFacts; lang: KpLang; date: Date; settings: KpSettings };

// ── required data ──
export function kpTitle(l: KpLead) { return (l.projectName?.trim() || l.name?.trim() || "").replace(/^Угода #\d+$/, ""); }
export function kpSiteType(i: Pick<KpInput, "lead" | "facts">) { return String(i.facts.siteType ?? i.lead.service ?? "").trim(); }
export function kpDeadline(i: Pick<KpInput, "lead" | "facts">) { return String(i.facts.deadline ?? i.facts.kpDraft?.timeline ?? i.lead.projectDeadline ?? "").trim(); }
const isCard = (t: string) => /візитк|визитк|business card|wizytówk/i.test(t);
const LOCALE: Record<KpLang, string> = { uk: "uk-UA", ru: "ru-RU", pl: "pl-PL", en: "en-GB" };
const FROM: Record<KpLang, string> = { uk: "від", ru: "от", pl: "od", en: "from" };
/** the price shown: the lead's amount → the confirmed «від …» of the КП draft → the site's public «від 200 €» for a business card */
export function kpPrice(i: Pick<KpInput, "lead" | "facts"> & { lang?: KpLang }): string {
  const a = Number(i.lead.amount);
  const lang: KpLang = isKpLang(i.lang) ? i.lang : "uk";
  if (Number.isFinite(a) && a > 0) return `${new Intl.NumberFormat(LOCALE[lang]).format(a)} ${i.lead.currency === "UAH" ? (lang === "uk" || lang === "ru" ? "грн" : "UAH") : i.lead.currency === "USD" ? "$" : "€"}`;
  if (i.facts.kpDraft?.price?.trim()) return i.facts.kpDraft.price.trim();
  if (isCard(kpSiteType(i))) return `${FROM[lang]} ${SITE.prices[0].from} €`;
  return "";
}
/** what is missing for a КП (empty → may publish). The labels go into «КП не створено: бракує …». */
export function kpMissing(i: Pick<KpInput, "lead" | "facts">, confirmedCount: number): string[] {
  const m: string[] = [];
  if (!kpTitle(i.lead)) m.push("назва / ім'я клієнта");
  if (!kpSiteType(i)) m.push("тип сайту");
  if (!kpPrice(i)) m.push("ціна (сума в ліді або «від …»)");
  if (!kpDeadline(i)) m.push("терміни");
  if (confirmedCount < 1) m.push("хоча б одне підтверджене поле з AI-розбору розмови");
  return m;
}

// ── texts (the client's language) ──
const T: Record<KpLang, Record<string, string>> = {
  uk: { siteFor: "Сайт для", task: "Ваша задача", goal: "Мета", solution: "Рішення", langs: "Мови сайту", similar: "Схожі проєкти", more: "Переглянути більше проєктів", why: "Чому AlphaDigital", sites: "сайтів", since: "студія з", marketing: "Досвід у маркетингу: робимо сайти, що приводять заявки", rating: "рейтинг", reviews: "відгуків", includes: "Що входить", process: "Процес і терміни", p1: "Перший варіант", p2: "Правки", p3: "Готовий сайт", terms: "Терміни", price: "Вартість і оплата", pay1: "50 € на старті — зараховуються у вартість", pay2: "50% після перших 2 блоків (мінус 50 €)", pay3: "50% після готового сайту", mono: "«Покупка частинами» monobank", next: "Наступний крок", discuss: "Обговорити", call: "Подзвонити", name: "Ім'я", phone: "Телефон", sent: "Дякуємо! Зв'яжемося найближчим часом.", err: "Не вдалося надіслати — подзвоніть нам, будь ласка.", slide: "Слайд", seo: "SEO-база: структура, мета-теги, карта сайту", speed: "Швидке завантаження на телефоні", leads: "Заявки одразу в Telegram і CRM", analytics: "Аналітика: Google Analytics і цілі", cart: "Каталог, кошик і оформлення замовлення", page: "Сторінка" },
  ru: { siteFor: "Сайт для", task: "Ваша задача", goal: "Цель", solution: "Решение", langs: "Языки сайта", similar: "Похожие проекты", more: "Посмотреть больше проектов", why: "Почему AlphaDigital", sites: "сайтов", since: "студия с", marketing: "Опыт в маркетинге: делаем сайты, которые приводят заявки", rating: "рейтинг", reviews: "отзывов", includes: "Что входит", process: "Процесс и сроки", p1: "Первый вариант", p2: "Правки", p3: "Готовый сайт", terms: "Сроки", price: "Стоимость и оплата", pay1: "50 € на старте — засчитываются в стоимость", pay2: "50% после первых 2 блоков (минус 50 €)", pay3: "50% после готового сайта", mono: "«Покупка частями» monobank", next: "Следующий шаг", discuss: "Обсудить", call: "Позвонить", name: "Имя", phone: "Телефон", sent: "Спасибо! Свяжемся в ближайшее время.", err: "Не удалось отправить — позвоните нам, пожалуйста.", slide: "Слайд", seo: "SEO-база: структура, мета-теги, карта сайта", speed: "Быстрая загрузка на телефоне", leads: "Заявки сразу в Telegram и CRM", analytics: "Аналитика: Google Analytics и цели", cart: "Каталог, корзина и оформление заказа", page: "Страница" },
  pl: { siteFor: "Strona dla", task: "Twoje zadanie", goal: "Cel", solution: "Rozwiązanie", langs: "Języki strony", similar: "Podobne projekty", more: "Zobacz więcej projektów", why: "Dlaczego AlphaDigital", sites: "stron", since: "studio od", marketing: "Doświadczenie w marketingu: robimy strony, które przynoszą zapytania", rating: "ocena", reviews: "opinii", includes: "Co zawiera", process: "Proces i terminy", p1: "Pierwsza wersja", p2: "Poprawki", p3: "Gotowa strona", terms: "Termin", price: "Cena i płatność", pay1: "50 € na start — wliczane w cenę", pay2: "50% po pierwszych 2 blokach (minus 50 €)", pay3: "50% po gotowej stronie", mono: "Raty monobank", next: "Następny krok", discuss: "Omówić", call: "Zadzwoń", name: "Imię", phone: "Telefon", sent: "Dziękujemy! Skontaktujemy się wkrótce.", err: "Nie udało się wysłać — prosimy zadzwonić.", slide: "Slajd", seo: "Podstawy SEO: struktura, meta tagi, mapa strony", speed: "Szybkie ładowanie na telefonie", leads: "Zapytania od razu w Telegram i CRM", analytics: "Analityka: Google Analytics i cele", cart: "Katalog, koszyk i zamówienie", page: "Strona" },
  en: { siteFor: "Website for", task: "Your task", goal: "Goal", solution: "Solution", langs: "Site languages", similar: "Similar projects", more: "See more projects", why: "Why AlphaDigital", sites: "websites", since: "studio since", marketing: "Marketing background: we build sites that bring leads", rating: "rating", reviews: "reviews", includes: "What's included", process: "Process and timeline", p1: "First version", p2: "Revisions", p3: "Finished site", terms: "Timeline", price: "Price and payment", pay1: "€50 at the start — counted towards the price", pay2: "50% after the first 2 blocks (minus €50)", pay3: "50% after the finished site", mono: "monobank instalments", next: "Next step", discuss: "Discuss", call: "Call", name: "Name", phone: "Phone", sent: "Thank you! We'll get in touch soon.", err: "Could not send — please call us.", slide: "Slide", seo: "SEO basics: structure, meta tags, sitemap", speed: "Fast loading on phones", leads: "Leads straight to Telegram and CRM", analytics: "Analytics: Google Analytics and goals", cart: "Catalogue, cart and checkout", page: "Page" },
};
const LANG_NAME: Record<string, string> = { uk: "Українська", ru: "Русский", pl: "Polski", en: "English", de: "Deutsch" };

// ── «частина даних не цією мовою» ──
// Facts from the conversation are never translated automatically: the owner sees which of them do not look like the КП language.
const CYR = /[\u0400-\u04FF]/, UK_ONLY = /[іїєґ]/i, RU_ONLY = /[ыэъё]/i, LAT_WORD = /\b[A-Za-zÀ-ž]{3,}\b/g, CYR_WORD = /[\u0400-\u04FF]{3,}/g;
function looksForeign(text: string, lang: KpLang): boolean {
  const t = text.trim();
  if (!t) return false;
  if (lang === "pl" || lang === "en") return CYR.test(t);
  if (lang === "uk" && RU_ONLY.test(t)) return true;
  if (lang === "ru" && UK_ONLY.test(t)) return true;
  // uk / ru: a text written mostly in Latin words (brand names alone are fine)
  const lat = (t.match(LAT_WORD) ?? []).length, cyr = (t.match(CYR_WORD) ?? []).length;
  return lat >= 3 && lat > cyr;
}
/** the facts of the КП that are not in its language (labels for the warning); the client's name / company is never checked */
export function kpForeignFields(i: Pick<KpInput, "lead" | "facts" | "lang">): string[] {
  const f = i.facts, d = f.kpDraft;
  const parts: [string, unknown[]][] = [
    ["тип сайту", [kpSiteType(i)]], ["задача", [f.summary, d?.problem]], ["цілі", f.needs ?? []], ["рішення", [d?.solution]],
    ["сторінки й блоки", (f.pages ?? []).flatMap((p) => [p.name, ...p.blocks])], ["терміни", [kpDeadline(i)]], ["ціна", [d?.price]],
  ];
  return parts.filter(([, vals]) => vals.some((v) => typeof v === "string" && looksForeign(v, i.lang))).map(([k]) => k);
}

// ── slides ──
export const SLIDE_KEYS = ["cover", "task", "goal", "solution", "cases", "why", "includes", "process", "price", "next"] as const;
export type SlideKey = (typeof SLIDE_KEYS)[number];
export type Slide = { key: SlideKey; dark: boolean; html: string };

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const para = (s: string) => esc(s).split(/\n+/).map((p) => `<p>${p}</p>`).join("");

/** 3 site cases closest to the lead: same type first, then the same niche (no invented work) */
export function pickCases(siteType: string, niche: string, n = 3) {
  const t = siteType.toLowerCase(), ni = niche.toLowerCase();
  const typeOf = (c: (typeof SITE.cases)[number]) => c.type.toLowerCase();
  const wantType = /магазин|shop|sklep|каталог/.test(t) ? "інтернет-магазин" : /корпор|corporate|firmow/.test(t) ? "корпоративний сайт" : /редизайн|redesign/.test(t) ? "редизайн" : /ленд|landing/.test(t) ? "лендинг" : "";
  const score = (c: (typeof SITE.cases)[number]) => (wantType && typeOf(c) === wantType ? 2 : 0) + (ni && (c.niche.toLowerCase().includes(ni) || ni.includes(c.niche.toLowerCase().split(" ")[0])) ? 3 : 0);
  return [...SITE.cases].map((c, i) => ({ c, s: score(c), i })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, n).map((x) => x.c);
}
/** 3 real reviews (verbatim, shortened) + the rating counted from all of them */
export function pickReviews(n = 3, max = 220) {
  const all = SITE.reviews;
  const rating = all.length ? Math.round((all.reduce((s, r) => s + r.rating, 0) / all.length) * 10) / 10 : 0;
  const picked = all.filter((r) => r.rating === 5 && r.text.length >= 80).sort((a, b) => b.text.length - a.text.length).slice(0, n)
    .map((r) => ({ name: r.name, text: r.text.length > max ? `${r.text.slice(0, max).replace(/\s+\S*$/, "")}…` : r.text }));
  return { rating, count: all.length, picked };
}

export function buildSlides(i: KpInput): Slide[] {
  const t = T[i.lang];
  const f = i.facts;
  const s: Slide[] = [];
  const title = kpTitle(i.lead);
  const type = kpSiteType(i);
  const dateStr = i.date.toLocaleDateString(LOCALE[i.lang], { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Kyiv" });
  s.push({ key: "cover", dark: true, html: `<div class="logo">Alpha<b>Digital</b></div><p class="kicker">${esc(type)}</p><h1>${esc(t.siteFor)}<br><span>${esc(title)}</span></h1><p class="date">${esc(dateStr)}</p>` });
  // the client-facing «problem» of the КП draft first; the call summary is the owner's note (budget, competitors, «send the КП tomorrow»)
  const task = f.kpDraft?.problem || f.summary;
  if (task) s.push({ key: "task", dark: false, html: `<h2>${t.task}</h2><div class="lead">${para(task)}</div>` });
  if (f.needs?.length) s.push({ key: "goal", dark: true, html: `<h2>${t.goal}</h2><ul class="ticks">${f.needs.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` });
  const pages: PageBlock[] = f.pages ?? [];
  const langs = f.languages ?? [];
  if (pages.length || f.kpDraft?.solution) s.push({ key: "solution", dark: false, html: `<h2>${t.solution}</h2>${f.kpDraft?.solution ? `<div class="lead">${para(f.kpDraft.solution)}</div>` : ""}${pages.length ? `<div class="pages">${pages.map((p) => `<div class="pg"><b>${esc(p.name)}</b>${p.blocks.length ? `<ol>${p.blocks.map((b) => `<li>${esc(b)}</li>`).join("")}</ol>` : ""}</div>`).join("")}</div>` : ""}${langs.length ? `<p class="langs">${t.langs}: ${langs.map((l) => esc(LANG_NAME[l] ?? l)).join(" · ")}</p>` : ""}` });
  const cases = pickCases(type, String(f.niche ?? i.lead.niche ?? ""));
  const casesUrl = `${i.settings.siteUrl}/cases?utm_source=kp&utm_medium=proposal`;
  if (cases.length) s.push({ key: "cases", dark: true, html: `<h2>${t.similar}</h2><div class="cases">${cases.map((c) => `<a class="case" href="${esc(c.href)}" target="_blank" rel="noopener" data-click="case"><img src="${esc(c.img480)}" srcset="${esc(c.img480)} 480w, ${esc(c.img)} 1200w" sizes="(max-width:700px) 90vw, 30vw" alt="${esc(c.name)}" loading="lazy" decoding="async" width="480" height="300"><b>${esc(c.name)}</b><span>${esc(c.label)}</span></a>`).join("")}</div><a class="btn" href="${esc(casesUrl)}" target="_blank" rel="noopener" data-click="more_projects">${t.more} →</a>` });
  const rv = pickReviews();
  s.push({ key: "why", dark: false, html: `<h2>${t.why}</h2><div class="stats"><div><b>${esc(SITE.stats.sitesTotal)}</b><span>${t.sites} ${esc((SITE.stats.sitesPeriod as Record<string, string>)[i.lang] ?? SITE.stats.sitesPeriod.uk)}</span></div><div><b>${SITE.stats.since}</b><span>${t.since} ${SITE.stats.since}</span></div><div><b>${rv.rating.toFixed(1)}</b><span>${t.rating} · ${rv.count} ${t.reviews}</span></div></div><p class="note">${t.marketing}</p><div class="reviews">${rv.picked.map((r) => `<blockquote><p>${esc(r.text)}</p><cite>${esc(r.name)}</cite></blockquote>`).join("")}</div>` });
  const inc = [t.seo, t.speed, t.leads, t.analytics, ...(/магазин|shop|sklep|каталог/i.test(type) ? [t.cart] : [])];
  s.push({ key: "includes", dark: true, html: `<h2>${t.includes}</h2><ul class="ticks">${inc.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` });
  s.push({ key: "process", dark: false, html: `<h2>${t.process}</h2><ol class="steps"><li><b>1</b>${t.p1}</li><li><b>2</b>${t.p2}</li><li><b>3</b>${t.p3}</li></ol><p class="lead">${t.terms}: <b>${esc(kpDeadline(i))}</b></p>` });
  s.push({ key: "price", dark: true, html: `<h2>${t.price}</h2><p class="big">${esc(kpPrice(i))}</p><ol class="pay"><li>${t.pay1}</li><li>${t.pay2}</li><li>${t.pay3}</li></ol><p class="note">${t.mono}</p>` });
  const st = i.settings;
  const tel = st.phone.replace(/[^\d+]/g, "");
  s.push({ key: "next", dark: false, html: `<h2>${t.next}</h2><form class="form" data-kp-form><input name="name" autocomplete="name" placeholder="${t.name}" maxlength="100"><input name="phone" type="tel" autocomplete="tel" placeholder="${t.phone}" required maxlength="30"><button class="btn" type="submit" data-click="discuss">${t.discuss}</button><p class="msg" data-ok="${esc(t.sent)}" data-err="${esc(t.err)}" aria-live="polite"></p></form><div class="contacts">${tel ? `<a href="tel:${esc(tel)}" data-click="phone">${t.call}: ${esc(st.phone)}</a>` : ""}${st.telegram ? `<a href="https://t.me/${esc(st.telegram)}" target="_blank" rel="noopener" data-click="telegram">Telegram</a>` : ""}${st.whatsapp ? `<a href="https://wa.me/${esc(st.whatsapp)}" target="_blank" rel="noopener" data-click="whatsapp">WhatsApp</a>` : ""}</div>` });
  return s;
}

const CSS = `*{box-sizing:border-box}html,body{margin:0;height:100%}body{font-family:Onest,system-ui,sans-serif;color:#0B0D17;background:#0B0D17;-webkit-font-smoothing:antialiased}
.deck{height:100dvh;overflow-y:auto;scroll-snap-type:y mandatory;scroll-behavior:smooth}.s{min-height:100dvh;scroll-snap-align:start;display:flex;flex-direction:column;justify-content:center;padding:clamp(28px,6vw,96px) clamp(20px,8vw,140px);background:#F4F5F9}
.s.d{background:#0B0D17;color:#fff}.s>*{max-width:1100px;width:100%;margin-left:auto;margin-right:auto}h1,h2{font-family:'Inter Tight',Onest,sans-serif;font-weight:600;letter-spacing:-.02em;margin:0 0 .5em}h1{font-size:clamp(36px,7vw,84px);line-height:1.02}h1 span{color:#2B54FF}h2{font-size:clamp(28px,4.4vw,56px);line-height:1.08}
.logo{font-family:'Inter Tight',sans-serif;font-weight:600;font-size:22px;margin-bottom:auto;padding-bottom:40px}.logo b{color:#2B54FF;font-weight:600}.kicker{text-transform:uppercase;letter-spacing:.12em;font-size:13px;opacity:.7;margin:0 auto 14px}.date{opacity:.6;margin-top:28px}
.lead{font-size:clamp(18px,2.1vw,24px);line-height:1.5;color:inherit}.lead p{margin:0 0 .7em}.s:not(.d) .lead{color:#3A4152}.note{opacity:.75;font-size:15px}
.ticks{list-style:none;padding:0;margin:0 auto;display:grid;gap:14px;font-size:clamp(18px,2vw,24px)}.ticks li{padding-left:36px;position:relative;line-height:1.35}.ticks li:before{content:"";position:absolute;left:0;top:.2em;width:22px;height:22px;border-radius:50%;background:#2B54FF;-webkit-mask:radial-gradient(circle,#000 30%,transparent 32%);mask:none;box-shadow:inset 0 0 0 6px #2B54FF}
.pages{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:18px auto}.pg{background:#fff;border:1px solid #E3E6EE;border-radius:16px;padding:16px 18px}.pg ol{margin:8px 0 0;padding-left:20px;color:#5A6072;line-height:1.6}.langs{color:#5A6072}
.cases{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:10px auto 24px}.case{display:flex;flex-direction:column;gap:6px;color:#fff;text-decoration:none}.case img{width:100%;height:auto;aspect-ratio:16/10;object-fit:cover;border-radius:14px;background:#1a1d2b}.case span{font-size:14px;opacity:.65}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;align-self:flex-start;width:auto;padding:16px 26px;border-radius:999px;background:#2B54FF;color:#fff;border:0;font:600 16px Onest,sans-serif;text-decoration:none;cursor:pointer}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:6px auto 8px}.stats div{background:#fff;border:1px solid #E3E6EE;border-radius:16px;padding:18px}.stats b{display:block;font:600 clamp(30px,4vw,48px) 'Inter Tight',sans-serif;color:#2B54FF}.stats span{color:#5A6072}
.reviews{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:10px}blockquote{margin:0;background:#fff;border:1px solid #E3E6EE;border-radius:16px;padding:16px;font-size:15px;line-height:1.5;color:#3A4152}blockquote cite{display:block;margin-top:8px;font-style:normal;font-weight:600;color:#0B0D17}
.steps{list-style:none;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:8px auto 22px}.steps li{background:#fff;border:1px solid #E3E6EE;border-radius:16px;padding:20px;font-size:18px}.steps b{display:block;color:#2B54FF;font:600 32px 'Inter Tight',sans-serif}
.big{font:600 clamp(40px,7vw,80px) 'Inter Tight',sans-serif;margin:0 auto 18px;color:#fff}.pay{display:grid;gap:10px;font-size:clamp(17px,1.9vw,22px);padding-left:24px;line-height:1.4}
.form{display:grid;grid-template-columns:1fr 1fr auto;gap:12px;margin:8px auto 18px}.form input{padding:16px 18px;border-radius:14px;border:1px solid #E3E6EE;font:16px Onest,sans-serif;background:#fff}.form .msg{grid-column:1/-1;margin:0;color:#2B54FF}.contacts{display:flex;flex-wrap:wrap;gap:18px}.contacts a{color:#2B54FF;font-weight:600;text-decoration:none;font-size:18px}
.bar{position:fixed;left:0;top:0;height:3px;background:#2B54FF;width:0;z-index:5;transition:width .25s}.num{position:fixed;right:16px;bottom:14px;font:600 13px Onest,sans-serif;color:#8a90a2;z-index:5;background:rgba(11,13,23,.55);padding:6px 10px;border-radius:999px;backdrop-filter:blur(6px)}
@media (max-width:760px){.cases,.reviews,.stats,.steps{grid-template-columns:1fr}.form{grid-template-columns:1fr}.btn{width:100%}.s{justify-content:flex-start;padding-top:56px}.reviews blockquote:nth-child(n+2){display:none}}
@media (prefers-reduced-motion:reduce){.deck{scroll-behavior:auto}}`;

// the page script: arrows / PageUp-Down / wheel are native (scroll-snap) + keys; progress; tracking to the SITE's /api/kp-track only
const JS = (slug: string, keys: SlideKey[]) => `(function(){var K=${JSON.stringify(slug)},S=${JSON.stringify(keys)},d=document.querySelector('.deck'),ss=[].slice.call(document.querySelectorAll('.s')),bar=document.querySelector('.bar'),num=document.querySelector('.num'),cur=0,t0=Date.now(),sid=Math.random().toString(36).slice(2,12),dev=/Mobi|Android|iPhone/i.test(navigator.userAgent)?'mobile':'desktop';
function send(o){try{o.k=K;o.sid=sid;o.dev=dev;fetch('/api/kp-track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(o),keepalive:true,credentials:'omit'}).catch(function(){})}catch(e){}}
function leave(){var sec=Math.round((Date.now()-t0)/1000);if(sec>0)send({ev:'slide',i:cur+1,key:S[cur],sec:sec});t0=Date.now()}
function show(i){if(i===cur)return;leave();cur=i;bar.style.width=((i+1)/ss.length*100)+'%';num.textContent=(i+1)+' / '+ss.length}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting&&e.intersectionRatio>=.55)show(ss.indexOf(e.target))})},{root:d,threshold:[.55]});ss.forEach(function(s){io.observe(s)});
bar.style.width=(1/ss.length*100)+'%';num.textContent='1 / '+ss.length;send({ev:'open',n:ss.length});
document.addEventListener('keydown',function(e){var k=e.key;if(e.target.tagName==='INPUT')return;if(k==='ArrowDown'||k==='ArrowRight'||k==='PageDown'||k===' '){e.preventDefault();go(cur+1)}else if(k==='ArrowUp'||k==='ArrowLeft'||k==='PageUp'){e.preventDefault();go(cur-1)}else if(k==='Home'){go(0)}else if(k==='End'){go(ss.length-1)}});
function go(i){i=Math.max(0,Math.min(ss.length-1,i));ss[i].scrollIntoView({behavior:'smooth'})}
document.addEventListener('click',function(e){var a=e.target.closest('[data-click]');if(a&&a.getAttribute('data-click')!=='discuss')send({ev:'click',target:a.getAttribute('data-click'),i:cur+1})});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden')leave()});
var f=document.querySelector('[data-kp-form]');if(f)f.addEventListener('submit',function(e){e.preventDefault();var m=f.querySelector('.msg'),ph=f.phone.value.trim();if(!ph)return;send({ev:'click',target:'discuss',i:cur+1});
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'lead',form:'kp',source:'КП',page:'/kp',service:'КП',phone:ph,name:f.name.value.trim(),channel:'phone',lead_id:'kp-'+K.slice(0,24),utm_source:'kp',utm_medium:'proposal',utm_content:K.slice(0,12)})}).then(function(r){m.textContent=r.ok?m.dataset.ok:m.dataset.err;if(r.ok)f.reset()}).catch(function(){m.textContent=m.dataset.err})});})();`;

/** the whole static page — one file, no CRM address, no lead id, no CRM field names */
export function renderKpHtml(i: KpInput, o: { preview?: boolean } = {}): string {
  const slides = buildSlides(i);
  const title = `${T[i.lang].siteFor} ${kpTitle(i.lead)} — AlphaDigital`;
  return `<!doctype html><html lang="${i.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title><meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#0B0D17">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@400;600&family=Inter+Tight:wght@600&display=swap"><style>${CSS}</style></head>
<body><div class="bar"></div><main class="deck">${slides.map((s, n) => `<section class="s${s.dark ? " d" : ""}" data-key="${s.key}" aria-label="${T[i.lang].slide} ${n + 1}">${s.html}</section>`).join("\n")}</main><div class="num" aria-hidden="true"></div>
${o.preview ? "" : `<script>${JS(i.slug, slides.map((s) => s.key))}</script>`}</body></html>`;
}

/** KP stats for the card from the tracked events */
export type KpEventRow = { kind: string; slide: number | null; key: string | null; sec: number | null; target: string | null; sid: string | null; at: Date };
export function kpStats(ev: KpEventRow[], slideKeys: string[]) {
  const opens = ev.filter((e) => e.kind === "open");
  const lastOpen = opens.reduce<Date | null>((m, e) => (!m || e.at > m ? e.at : m), null);
  const maxSlide = ev.reduce((m, e) => Math.max(m, e.slide ?? 0), 0);
  const priceIdx = slideKeys.indexOf("price") + 1;
  const priceSec = ev.filter((e) => e.kind === "slide" && (e.key === "price" || (priceIdx > 0 && !e.key && e.slide === priceIdx))).reduce((s, e) => s + (e.sec ?? 0), 0);
  const clicks: Record<string, number> = {};
  for (const e of ev) if (e.kind === "click" && e.target) clicks[e.target] = (clicks[e.target] ?? 0) + 1;
  return { opens: opens.length, lastOpen, maxSlide, total: slideKeys.length, priceSec, clicks };
}
export { CLICK_LABEL } from "@/lib/kpLabels";
