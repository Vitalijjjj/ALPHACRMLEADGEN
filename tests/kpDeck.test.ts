// КП v2 (структура Q Bureau, стиль alphadigitalua.com): порожній слайд не показується; суми оплати; відгуки не обрізані
// посеред речення й без цін / «шаблону»; у HTML / PDF немає домену CRM і id ліда; правки власника зберігаються й не перетираються.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_KP, type KpInput } from "@/lib/kp";
import { aiDeck, applyOp, buildSlides, deadlineDays, deadlineRange, reviewPl, kpReviewPool, latinName, TEAM_NAME, clientName, clientSentence, fixSpacing, blockNote, mergeDeck, parseHeaded, paymentPlan, pickReviewsV2, renderKpHtml, reviewLang, reviewOk, shortReview, slideEmpty, timelinePhases, toStored, visibleSlides } from "@/lib/kpDeck";

const LEAD_ID = "cmz9leadid0000000000000a";
const base = (o: Partial<KpInput> = {}, facts: KpInput["facts"] = {}): KpInput => ({
  slug: "S".repeat(40), lang: "uk", date: new Date("2026-12-28T10:00:00Z"), settings: { ...DEFAULT_KP },
  lead: { name: "Ірина", projectName: "Стоматологія «Усмішка»", amount: 450, currency: "EUR", service: "Лендинг", projectDeadline: "3 тижні", niche: "стоматологія" },
  facts: { niche: "стоматологія", pages: [{ name: "Лендинг", blocks: ["Перший екран", "Ціни", "Лікарі", "Відгуки", "Форма запису"] }], kpDraft: { problem: "Записів мало", concept: "Довіра до лікаря — ще до візиту", steps: "Спершу спокій — фото | Потім ясність — ціни | Одразу запис — Telegram" }, ...facts },
  ...o,
});

test("порожній слайд не показується; поле без значення не виводиться; «Хостинг» — лише з ціною в налаштуваннях", () => {
  const keys = buildSlides(base()).map((s) => s.key);
  for (const k of ["feature", "later", "hosting", "pages"]) assert.ok(!keys.includes(k as never), `no data → no «${k}»`);
  // 5 blocks → the structure slide describes them itself (no «Блоки детально» repeating the same names)
  assert.deepEqual(keys, ["cover", "idea", "structure", "cases", "leads", "why", "timeline", "price", "payment", "start"]);
  assert.ok(buildSlides(base()).find((s) => s.key === "structure")!.html.includes("Ціни одразу на сайті"), "descriptions on the structure slide");
  const many = base({}, { pages: [{ name: "Головна", blocks: ["Перший екран", "Ціни", "Лікарі", "Відгуки", "Форма запису", "Питання", "Карта"] }] });
  assert.deepEqual(buildSlides(many).filter((s) => s.key.startsWith("blocks")).length, 2, "7 blocks → names on «Структура», details on 2 slides (4 + 3)");
  // the hosting slide appears only when the owner set a price
  const withHosting = base({ settings: { ...DEFAULT_KP, template: { ...DEFAULT_KP.template, hostingPrice: "20" } } });
  const hs = buildSlides(withHosting);
  assert.ok(hs.some((s) => s.key === "hosting" && s.html.includes("20 €")));
  // no deadline in the conversation → the preset's default (landing: 3 days, from the site's price table)
  const noDl = base({ lead: { ...base().lead, projectDeadline: null } }, { pages: base().facts.pages });
  assert.ok(renderKpHtml(noDl).includes('data-key="timeline"') && /До 3 днів/.test(renderKpHtml(noDl).replace(/<\/?mark>/g, "")), "preset term");
  // multilingual: 5–7 days by default (owner's decision 26.12.2026) — the range is shown as is, not «до 7»
  const multi = renderKpHtml(base({ lead: { ...base().lead, projectDeadline: null, service: "Багатомовний сайт" } }, { pages: base().facts.pages }));
  assert.ok(multi.includes('data-key="timeline"') && multi.includes("5–7 днів") && !multi.includes("До 7 днів"), "multilingual 5–7 days");
  assert.ok(multi.includes("Запуск за 5–7 днів"), "«що входить» with the range");
  // no deadline anywhere (the owner cleared the preset's term) → no timeline, no empty «Терміни:»
  const cleared = { ...DEFAULT_KP, template: { ...DEFAULT_KP.template, presets: { landing: { uk: { days: null } } } } };
  const noAny = base({ settings: cleared, lead: { ...base().lead, projectDeadline: null } }, { pages: base().facts.pages });
  const html = renderKpHtml(noAny);
  assert.ok(!html.includes('data-key="timeline"'), "no timeline without a deadline");
  assert.ok(!/Терміни:\s*</.test(html));
  // an empty element is never printed outside the editor
  assert.ok(!/<(strong|span|p|h2)( class="[^"]*")?><\/\1>/.test(renderKpHtml(base())), "no empty tags");
  // the template switches a slide off by default
  const off = base({ settings: { ...DEFAULT_KP, template: { ...DEFAULT_KP.template, off: ["leads"] } } });
  assert.ok(!buildSlides(off).some((s) => s.key === "leads"));
});

test("суми оплати рахуються з ціни ліда (кілька цін): 50 € → показ → 50% − 50 € → 50%; A + B = ціна", () => {
  assert.deepEqual(paymentPlan(350), { pre: 50, a: 175, b: 175, extra: 125 });
  assert.deepEqual(paymentPlan(450), { pre: 50, a: 225, b: 225, extra: 175 });
  assert.deepEqual(paymentPlan(1500), { pre: 50, a: 750, b: 750, extra: 700 });
  assert.deepEqual(paymentPlan(999), { pre: 50, a: 500, b: 499, extra: 450 });
  for (const p of [100, 350, 451, 999, 1500, 2750]) { const x = paymentPlan(p)!; assert.equal(x.a + x.b, p, `${p}: A + B = price`); assert.equal(x.extra, x.a - 50); }
  assert.equal(paymentPlan(80), null, "below 100 € — no split");
  const pay = buildSlides(base({ lead: { ...base().lead, amount: 350 } }), { ctx: { rate: { eur: 47.9354, date: "28.12.2026" } } }).find((s) => s.key === "payment")!.html;
  assert.ok(pay.includes("175 € + 175 € = 350 €") || pay.includes("175\u00a0€ + 175\u00a0€ = 350\u00a0€"), "the summary line");
  assert.ok(pay.includes("доплата 125 €"), "50% minus the 50 € prepayment");
  assert.match(pay, /≈ 2\s400 ₴ за курсом НБУ на 28\.12\.2026/, "≈ X ₴ at the NBU rate of the day");
  // no amount in the lead («від 450 €» from the draft) → percentages only, no invented sums
  const from = buildSlides(base({ lead: { ...base().lead, amount: null } }, { ...base().facts, kpDraft: { price: "від 450 €" } })).find((s) => s.key === "payment")!.html;
  assert.ok(from.includes("50%") && !from.includes(" = "), "no summary line without an exact price");
  // a Polish КП: no hryvnia line
  const pl = buildSlides(base({ lang: "pl" }), { ctx: { rate: { eur: 47.9, date: "28.12.2026" } } }).find((s) => s.key === "payment")!.html;
  assert.ok(!pl.includes("₴"));
});

test("відгуки: не обрізані посеред речення; без цін, «шаблону», конкурентів і зауважень; 2–3 у КП", () => {
  assert.equal(shortReview("Коротко і по суті."), "Коротко і по суті.");
  const long = "Перше речення про роботу. " + "Друге речення трохи довше, щоб перевищити межу. ".repeat(6);
  const cut = shortReview(long)!;
  assert.ok(cut.length <= 220 && /[.!?…]$/.test(cut), "cut at the end of a sentence");
  assert.equal(shortReview("Одне дуже довге речення без жодної крапки ".repeat(10)), null, "a first sentence over the limit → not used at all");
  assert.equal(reviewOk({ rating: 5, text: "Зробили сайт за 500 дол., все супер, рекомендую всім друзям і знайомим." }), false, "a price");
  assert.equal(reviewOk({ rating: 5, text: "Сайт на базі шаблонного рішення, але працює швидко і зручно для клієнтів." }), false, "«шаблон»");
  assert.equal(reviewOk({ rating: 5, text: "Все добре, але хотілося б швидше отримати першу версію сайту від команди." }), false, "a remark");
  assert.equal(reviewOk({ rating: 4, text: "Хороша команда, все зробили вчасно і якісно, рекомендую звертатися." }), false, "not 5 stars");
  assert.equal(reviewOk({ rating: 5, text: "Чудова команда, зробили все вчасно і якісно, рекомендую звертатися." }), true);
  const pool = kpReviewPool();
  assert.ok(pool.length >= 10, "enough clean reviews to choose from");
  for (const r of pool) { assert.ok(r.text.length <= 220, r.key); assert.ok(reviewOk({ rating: 5, text: r.text })); assert.ok(!/\d+\s*(дол|\$|€|грн)/i.test(r.text)); }
  const picked = pickReviewsV2({ chosen: [], niche: "стоматологія", lang: "uk" });
  assert.ok(picked.length >= 2 && picked.length <= 3);
  // the owner's choice wins
  const chosen = pickReviewsV2({ chosen: [pool[5].key, pool[7].key], niche: "", lang: "uk" });
  assert.deepEqual(chosen.map((x) => x.d).sort(), [pool[5].text, pool[7].text].sort());
  // the КП's language first (pl → Polish reviews), names as in the review; never Cyrillic in a pl КП
  assert.equal(reviewLang("Bardzo polecam, strona działa świetnie."), "pl");
  assert.equal(reviewLang("Дякую за сайт, усе зроблено швидко."), "uk");
  assert.equal(reviewLang("Great team, fast and clear."), "en");
  const pl = pickReviewsV2({ chosen: [], niche: "", lang: "pl" });
  const polishInPool = pool.filter((r) => r.lang === "pl");
  assert.ok(polishInPool.length >= 1, "the site has Polish reviews");
  assert.equal(pl[0] && reviewLang(pl[0].d), "pl", "a Polish review comes first");
  assert.equal(pl.filter((x) => reviewLang(x.d) === "pl").length, Math.min(3, polishInPool.length), "all Polish ones before others");
  for (const x of pl) { assert.ok(!/[\u0400-\u04FF]/.test(x.d)); assert.ok(pool.some((r) => latinName(r.name) === x.t && r.text === x.d), "the review's name, in Latin letters"); assert.ok(!/[\u0400-\u04FF]/.test(x.t), "a Latin name in a pl КП"); }
});

test("у HTML і в PDF-версії немає домену CRM, id ліда і назв полів CRM; кейси — лише зі справжніми скрінами сайту", () => {
  process.env.APP_URL = "https://alphacrmleadgen.vercel.app";
  const i = base();
  for (const mode of ["site", "print", "preview"] as const) {
    const html = renderKpHtml({ ...i, lead: { ...i.lead } }, { mode });
    for (const bad of ["alphacrmleadgen", "vercel.app", LEAD_ID, "/api/leads", "customFields", "projectDeadline", "siteStructure"]) assert.equal(html.includes(bad), false, `${mode}: «${bad}»`);
    assert.match(html, /<meta name="robots" content="noindex,nofollow/);
  }
  // on the site — a same-origin path (CSP img-src 'self'); in the CRM preview / PDF — the full site address
  const cases = buildSlides(i).find((s) => s.key === "cases")!.html;
  const imgs = [...cases.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(imgs.length, 3);
  for (const src of imgs) assert.match(src, /^\/images\/cases\/[\w-]+\.webp$/, "a real screenshot of the site");
  const pv = buildSlides(i, { mode: "preview" }).find((s) => s.key === "cases")!.html;
  for (const m of pv.matchAll(/<img src="([^"]+)"/g)) assert.match(m[1], /^https:\/\/www\.alphadigitalua\.com\/images\/cases\/[\w-]+\.webp$/);
  assert.match(cases, /cases\?utm_source=kp&amp;utm_medium=proposal/);
  // print = 16:9 pages
  assert.match(renderKpHtml(i, { mode: "print" }), /@page\{size:1280px 720px;margin:0\}/);
});

test("редагування зберігається і не перетирається новим AI-розбором; «Скинути до AI-версії»; копія, порядок, вимкнення", () => {
  const i = base();
  let m = mergeDeck(null, aiDeck(i));
  // edit the idea title and a block description
  let r = applyOp(m, { op: "set", id: "idea", f: "title", v: "Мій заголовок ідеї" });
  assert.ok(r.ok);
  if (!r.ok) return;
  r = applyOp(mergeDeck(r.doc, aiDeck(i)), { op: "set", id: "structure", f: "items.2.d", v: "Наші лікарі з досвідом 15 років" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const stored = JSON.parse(JSON.stringify(r.doc)); // as it is in the database
  // a NEW analysis changes the concept and the blocks → the owner's edited slides stay; they say «є новіша AI-версія»
  const i2 = base({}, { ...i.facts, kpDraft: { ...i.facts.kpDraft, concept: "Новий AI-заголовок" }, pages: [{ name: "Лендинг", blocks: ["Перший екран", "Ціни", "Лікарі", "Відгуки", "Форма запису", "FAQ"] }] });
  m = mergeDeck(stored, aiDeck(i2));
  const idea = m.slides.find((s) => s.id === "idea")!;
  assert.equal(idea.data.title, "Мій заголовок ідеї", "the owner's edit is not overwritten");
  assert.equal(idea.aiNew, true, "«Оновити з нової розмови?»");
  assert.ok(renderKpHtml(i2, { doc: stored }).includes("Наші лікарі з досвідом 15 років"));
  // a slide the owner did not touch follows the new AI version
  assert.ok(m.slides.find((s) => s.id === "cover")!.edited === false);
  // keep mine → no more question; accept → the AI version
  r = applyOp(m, { op: "keepMine", id: "idea" });
  assert.ok(r.ok && !mergeDeck(r.doc, aiDeck(i2)).slides.find((s) => s.id === "idea")!.aiNew);
  r = applyOp(m, { op: "reset", id: "idea" });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(mergeDeck(r.doc, aiDeck(i2)).slides.find((s) => s.id === "idea")!.data.title, "Новий AI-заголовок");
  // duplicate, move, switch off; delete only a copy
  let d = toStored(m);
  r = applyOp(mergeDeck(d, aiDeck(i2)), { op: "dup", id: "why" }, () => "abcd");
  assert.ok(r.ok); if (!r.ok) return; d = r.doc;
  assert.ok(d.slides.some((s) => s.id === "why~abcd"));
  r = applyOp(mergeDeck(d, aiDeck(i2)), { op: "move", id: "price", dir: -1 }); assert.ok(r.ok); if (!r.ok) return; d = r.doc;
  const ids = d.slides.map((s) => s.id);
  assert.ok(ids.indexOf("price") < ids.indexOf("timeline"), "moved up");
  r = applyOp(mergeDeck(d, aiDeck(i2)), { op: "toggle", id: "leads", on: false }); assert.ok(r.ok); if (!r.ok) return; d = r.doc;
  assert.ok(!buildSlides(i2, { doc: d }).some((s) => s.key === "leads"), "switched off → not in the page");
  assert.equal(applyOp(mergeDeck(d, aiDeck(i2)), { op: "remove", id: "why" }).ok, false, "the main slide is switched off, not deleted");
  assert.ok(applyOp(mergeDeck(d, aiDeck(i2)), { op: "remove", id: "why~abcd" }).ok);
  // add / remove a block in the structure
  r = applyOp(mergeDeck(d, aiDeck(i2)), { op: "addItem", id: "structure" }); assert.ok(r.ok); if (!r.ok) return;
  assert.equal(r.doc.slides.find((s) => s.id === "structure")!.data.items!.length, 6);
  // bad input
  assert.equal(applyOp(m, { op: "set", id: "idea", f: "__proto__", v: "x" }).ok, false);
  assert.equal(applyOp(m, { op: "set", id: "nope", f: "title", v: "x" }).ok, false);
  assert.equal(applyOp(m, { op: "theme", theme: { kind: "brand", accent: "red" } }).ok, false);
  assert.equal(applyOp(m, { op: "theme", theme: { kind: "brand", accent: "#B5532E", font: "Cormorant<script>" } }).ok, false);
  const th = applyOp(m, { op: "theme", theme: { kind: "brand", accent: "#B5532E", font: "Cormorant Garamond" } });
  assert.ok(th.ok);
  if (th.ok) { const h = renderKpHtml(i, { doc: th.doc }); assert.ok(h.includes("--ac:#B5532E") && h.includes("family=Cormorant+Garamond")); }
});

test("терміни з ліда → дні й таймлайн; «Далі, за потреби» та фішка — лише з даних", () => {
  assert.equal(deadlineDays("3 тижні, до кінця січня"), 21);
  assert.equal(deadlineDays("до 7 днів"), 7);
  assert.equal(deadlineDays("start w marcu", "4–5 tygodni"), 35);
  assert.equal(deadlineDays("2 weeks"), 14);
  assert.equal(deadlineDays("до кінця січня"), null);
  // day 1 = the day of payment (the first variant), then the whole site, the enquiries, the launch on the last day
  assert.deepEqual(timelinePhases(7), ["1", "2–4", "5–6", "7"]);
  assert.deepEqual(timelinePhases(5), ["1", "2–3", "4", "5"]);
  assert.deepEqual(timelinePhases(3), ["1", "2", "3", "3"]);
  assert.deepEqual(timelinePhases(21), ["1", "2–13", "14–20", "21"]);
  assert.deepEqual(timelinePhases(4), ["1", "2", "3", "4"]);
  assert.deepEqual(parseHeaded("Каталог: окрема сторінка з усіма напрямками | Фільтр | Картки"), { title: "Каталог", text: "окрема сторінка з усіма напрямками", items: [{ t: "Фільтр", d: "" }, { t: "Картки", d: "" }] });
  assert.equal(parseHeaded("Програма: День 1 — Прибуття | День 2 — Медина").items.length, 2);
  const withLater = buildSlides(base({}, { ...base().facts, kpDraft: { ...base().facts.kpDraft, extras: "Сторінки послуг: окремі сторінки під рекламу | Блог" } }));
  const later = withLater.find((s) => s.key === "later")!;
  assert.ok((later.foot ?? "").includes("Не входить у 450 €"), "«Не входить у {ціна}» in the footer, as in Q Bureau");
  const all = aiDeck(base());
  assert.ok(slideEmpty(all.find((s) => s.type === "feature")!, all));
  assert.equal(visibleSlides(all).length, 10);
});

test("заготовки «Шаблону КП»: тип за лідом, uk / pl, правки власника; розмова важливіша за заготовку", async () => {
  const { presetTypeOf, presetFor, normalizePresets, DEFAULT_PRESETS, PRESET_TYPES } = await import("@/lib/kpPresets");
  assert.equal(presetTypeOf("АІ лендос"), "landing");
  assert.equal(presetTypeOf("Сайт-візитка"), "card");
  assert.equal(presetTypeOf("АІ корпоративний"), "corporate");
  assert.equal(presetTypeOf("Інтернет-магазин"), "shop");
  assert.equal(presetTypeOf("Strona wielojęzyczna"), "multilingual");
  assert.equal(presetTypeOf("Лендинг", ["uk", "pl"]), "landing", "the named type wins");
  assert.equal(presetTypeOf("", ["pl", "en"]), "multilingual");
  // every preset: 3 steps, blocks with descriptions, no prices or promises
  for (const t of PRESET_TYPES) for (const l of ["uk", "pl"] as const) {
    const p = DEFAULT_PRESETS[t][l];
    assert.equal(p.steps.split("|").length, 3, `${t}/${l} steps`);
    assert.ok(p.blocks.split("|").every((b) => b.includes(" — ")), `${t}/${l} blocks have descriptions`);
    for (const x of [p.headline, p.audience, p.steps, p.blocks, p.includes]) assert.ok(!/\d+\s*(€|грн|zł|\$)|гарант|gwarant|100\s*%|№\s*1/i.test(x), `${t}/${l}: no prices / guarantees`);
    if (l === "pl") assert.ok(!/[а-яіїєґ]/i.test(p.headline + p.audience + p.steps + p.blocks + p.includes), `${t}/pl is Polish`);
  }
  assert.equal(presetFor("landing", "en"), null);
  assert.equal(presetFor("landing", "ru")?.headline, DEFAULT_PRESETS.landing.uk.headline);
  // the owner's edits (normalized) win; an empty field keeps the standard text; days can be cleared
  const over = normalizePresets({ landing: { uk: { headline: "  Свій заголовок ", audience: "", days: "" } }, bogus: { uk: { headline: "x" } } });
  assert.deepEqual(over, { landing: { uk: { headline: "Свій заголовок", days: null, daysMin: null } } });
  // a range «5–7»: days = the upper bound, daysMin = the lower; a lower bound that is not lower is dropped
  assert.deepEqual(normalizePresets({ shop: { pl: { days: 7, daysMin: 5 } } }), { shop: { pl: { days: 7, daysMin: 5 } } });
  assert.deepEqual(normalizePresets({ shop: { pl: { days: 7, daysMin: 9 } } }), { shop: { pl: { days: 7, daysMin: null } } });
  assert.deepEqual(presetFor("multilingual", "pl") && { d: presetFor("multilingual", "pl")!.days, m: presetFor("multilingual", "pl")!.daysMin }, { d: 7, m: 5 });
  assert.equal(presetFor("landing", "uk", over)?.headline, "Свій заголовок");
  assert.equal(presetFor("landing", "uk", over)?.audience, DEFAULT_PRESETS.landing.uk.audience);
  assert.equal(presetFor("landing", "uk", over)?.days, null);
  // a lead without a conversation: the КП is built from the preset (cover, audience, 3 steps, blocks with descriptions, «що входить»)
  const bare = base({ lead: { ...base().lead, service: "Інтернет-магазин", projectDeadline: null } }, { pages: undefined, kpDraft: undefined });
  const deck = aiDeck(bare);
  const by = (k: string) => deck.find((x) => x.type === k)!.data;
  assert.equal(by("cover").title, DEFAULT_PRESETS.shop.uk.headline);
  assert.equal(by("idea").text, DEFAULT_PRESETS.shop.uk.audience);
  assert.equal(by("idea").items!.length, 3);
  assert.ok(by("structure").items!.some((x) => x.t === "Каталог" && /фільтри/i.test(x.d)));
  assert.ok(by("price").items!.some((x) => x.t === "Доставка Новою поштою"));
  assert.equal(by("price").items!.filter((x) => /telegram/i.test(x.t)).length, 1, "no duplicate of the standard Telegram item");
  assert.match(by("timeline").title!, /7 днів/);
  // the conversation wins over the preset
  const talked = aiDeck(base({}, { kpDraft: { headline: "Свій заголовок з розмови", audience: "Пацієнти району" } }));
  assert.equal(talked.find((x) => x.type === "cover")!.data.title, "Свій заголовок з розмови");
  assert.equal(talked.find((x) => x.type === "idea")!.data.text, "Пацієнти району.", "a full sentence");
  // «що входить» fits the slide: ≤ 9 lines, launch last, a page name is not repeated as an item
  const shopPages = [{ name: "Головна", blocks: ["Перший екран", "Новинки", "Категорії"] }, { name: "Каталог", blocks: ["Фільтри"] }, { name: "Товар", blocks: ["Фото"] }, { name: "Кошик", blocks: ["Оформлення"] }, { name: "Доставка", blocks: [] }, { name: "Контакти", blocks: [] }, { name: "Блог", blocks: [] }];
  const busy = aiDeck(base({ lead: { ...base().lead, service: "Інтернет-магазин" } }, { pages: shopPages, languages: ["uk", "en"] })).find((x) => x.type === "price")!.data.items!;
  assert.ok(busy.length <= 9, `${busy.length} lines`);
  assert.match(busy[busy.length - 1].t, /^Запуск за/);
  assert.equal(busy.filter((x) => /^Кошик$/i.test(x.t)).length, 0, "«Кошик» is already in the page list");
  assert.match(busy[1].t, /^Сторінки: Каталог · Товар · Кошик · Доставка \+ ще 2 сторінки$/);
  // pl preset in a pl КП
  const pl = aiDeck({ ...bare, lang: "pl" });
  assert.equal(pl.find((x) => x.type === "cover")!.data.title, DEFAULT_PRESETS.shop.pl.headline);
});

test("XSS: текст клієнта / AI (назва, потреби, сторінки) не стає HTML у КП", () => {
  const X = `<script>alert(1)</script><img src=x onerror=alert(2)>"'`;
  const evil = base({ lead: { ...base().lead, name: X, projectName: `Клініка ${X}`, niche: X } },
    { niche: X, pages: [{ name: `Головна ${X}`, blocks: [`Блок ${X}`, "Ціни"] }], kpDraft: { problem: X, concept: `Ідея ${X}`, steps: X } } as unknown as KpInput["facts"]);
  for (const mode of [undefined, { preview: true }] as const) {
    const html = renderKpHtml(evil, mode ?? {});
    const body = html.replace(/<script>[\s\S]*?<\/script>/g, ""); // the page's own tracking script
    assert.ok(!/<script/i.test(body), "no injected <script>");
    assert.ok(!/<img[^>]+onerror/i.test(html), "no injected handler");
    assert.ok(body.includes("&lt;script&gt;"), "shown as text");
  }
});

test("термін-діапазон із розмови: «5–7 днів» показується як є; «до 7 днів» — «До 7 днів»", () => {
  assert.deepEqual(deadlineRange("5-7 днів"), { min: 5, max: 7 });
  assert.deepEqual(deadlineRange("до 7 днів"), { min: 7, max: 7 });
  assert.deepEqual(deadlineRange("2–3 тижні"), { min: 14, max: 21 });
  const html = renderKpHtml(base({ lead: { ...base().lead, projectDeadline: "5–7 днів" } }));
  assert.ok(html.includes("5–7 днів") && !html.includes("До 7 днів"));
});

test("pl-КП: відгуки не польською — в оригіналі, під ним переклад польською з позначкою «Tłumaczenie»; без перекладу (або текст змінився) — не показується", () => {
  const pool = kpReviewPool();
  const ua = pool.filter((r) => r.lang === "uk" && r.text.length <= 160 && reviewPl(r)).slice(0, 3);
  assert.equal(ua.length, 3);
  const picked = pickReviewsV2({ chosen: ua.map((r) => r.key), niche: "", lang: "pl" });
  assert.equal(picked.length, 3);
  for (const x of picked) { assert.ok(x.tr && !/[\u0400-\u04FF]/.test(x.tr), "Polish translation"); assert.ok(/[\u0400-\u04FF]/.test(x.d), "the original stays"); }
  const html = renderKpHtml(base({ lang: "pl", settings: { ...DEFAULT_KP, template: { ...DEFAULT_KP.template, reviews: ua.map((r) => r.key) } } }));
  assert.equal((html.match(/<small>Tłumaczenie<\/small>/g) ?? []).length, 3);
  assert.ok(html.includes(picked[0].tr!.slice(0, 18)) && html.includes(picked[0].d.slice(0, 18)));
  // the uk КП shows the same reviews without any translation
  assert.ok(!renderKpHtml(base({ settings: { ...DEFAULT_KP, template: { ...DEFAULT_KP.template, reviews: ua.map((r) => r.key) } } })).includes("Tłumaczenie"));
  // Polish reviews come first and get no translation
  const auto = pickReviewsV2({ chosen: [], niche: "", lang: "pl" });
  assert.ok(auto.every((x) => !x.tr) && auto.length === 3);
  // a translation is bound to the exact text: another text with the same key → none
  assert.equal(reviewPl({ key: ua[0].key, text: ua[0].text + " змінено" }), null);
  // the translation is editable in the КП editor like any other text
  const deck = aiDeck(base({ lang: "pl", settings: { ...DEFAULT_KP, template: { ...DEFAULT_KP.template, reviews: ua.map((r) => r.key) } } }));
  const r = applyOp(mergeDeck(null, deck), { op: "set", id: "why", f: "items.0.tr", v: "Poprawione tłumaczenie" });
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.doc.slides.find((x) => x.id === "why")!.data.items![0].tr, "Poprawione tłumaczenie");
});

test("терміни як на сайті (візитка / лендинг 3, корпоративний 5, магазин 7, багатомовний 5–7); більший термін з ліда; AI не впливає", () => {
  const term = (service: string, projectDeadline: string | null = null, languages?: string[]) => {
    const d = aiDeck(base({ lead: { ...base().lead, service, projectDeadline } }, { languages, deadline: "2 місяці", kpDraft: { timeline: "6 тижнів" } }));
    return d.find((s) => s.type === "timeline")!.data;
  };
  assert.equal(term("Сайт-візитка").title, "До 3 днів");
  assert.equal(term("Лендинг").title, "До 3 днів", "the AI deadline («2 місяці», «6 тижнів») does not change the term");
  assert.equal(term("Корпоративний сайт").title, "До 5 днів");
  assert.equal(term("Інтернет-магазин").title, "До 7 днів");
  assert.equal(term("Багатомовний сайт").title, "5–7 днів");
  assert.equal(term("Лендинг", "3 тижні").title, "До 21 дня", "a longer term the owner put on the lead");
  assert.equal(term("Інтернет-магазин", "3 дні").title, "До 7 днів", "a shorter term on the lead never shortens the site's term");
  // day 1 = the day of payment, the first variant
  const tl = term("Інтернет-магазин");
  assert.equal(tl.items![0].k, "1");
  assert.equal(tl.items![0].l, "день оплати");
  assert.match(tl.items![0].d, /^У день оплати/);
  const start = aiDeck(base()).find((s) => s.type === "start")!.data;
  assert.ok(start.chips!.includes("перший варіант — у день оплати"));
});

test("схожі проєкти: та сама ніша → тип сайту → країна → найсвіжіші", async () => {
  const { pickCasesV2 } = await import("@/lib/kpDeck");
  const names = (type: string, niche: string, lang: "uk" | "pl" = "uk") => pickCasesV2(type, niche, 3, lang).map((x) => x.t);
  assert.deepEqual(names("Корпоративний сайт", "будівництво").slice(0, 2), ["Львівміськбуд", "Status House"]);
  assert.deepEqual(names("Сайт-візитка", "салон краси").slice(0, 2), ["DICTATOR", "AxiomEU"]);
  assert.deepEqual(names("Лендинг", "стоматологія").slice(0, 2), ["Unique Orthodontics", "Innova Medical"]);
  // never another niche ahead of the same one
  for (const n of names("Корпоративний сайт", "будівництво")) assert.ok(!/DICTATOR|AxiomEU|L’Aura/.test(n), `${n}: beauty for construction`);
  for (const n of names("Strona firmowa", "logistyka", "pl")) assert.ok(!/marketing/i.test(pickCasesV2("Strona firmowa", "logistyka", 3, "pl").find((x) => x.t === n)!.d), `${n}: marketing for logistics`);
});

test("кейси: багатомовний лід без кейсів своєї ніші — спершу багатомовні кейси, не суміжна галузь", async () => {
  const { caseIsMulti, pickCasesV2 } = await import("@/lib/kpDeck");
  const SITE = (await import("@/lib/kpSiteData.json")).default as { cases: { name: string; href: string; img?: string }[] };
  const multi = new Set(SITE.cases.filter((c) => c.img && caseIsMulti(c.href)).map((c) => c.name));
  assert.ok(multi.size >= 3);
  assert.ok(caseIsMulti("https://stasautoimport.com/ua") && !caseIsMulti("https://www.epoxmax.pl/"));
  const got = pickCasesV2("Strona firmowa (wielojęzyczna)", "logistyka", 3, "pl", true).map((x) => x.t);
  for (const n of got) assert.ok(multi.has(n), `${n}: not a multilingual case`);
  // the lead's own niche still comes first
  assert.deepEqual(pickCasesV2("Багатомовний сайт", "будівництво", 2, "uk", true).map((x) => x.t), ["Львівміськбуд", "Status House"]);
  // the deck passes «multilingual» on its own
  const deck = aiDeck({ ...base(), lang: "pl", facts: { ...base().facts, niche: "logistyka", siteType: "Strona firmowa (wielojęzyczna)", languages: ["pl", "en", "uk"] } });
  for (const x of deck.find((d) => d.type === "cases")!.data.items ?? []) assert.ok(multi.has(x.t), `${x.t}: deck case not multilingual`);
});

test("відгуки: рейтинг — одна функція по всіх оцінках; без імен команди; pl — латиницею", async () => {
  const { siteRating } = await import("@/lib/kpDeck");
  const SITE = (await import("@/lib/kpSiteData.json")).default as { reviews: { rating?: number | null; source?: string }[] };
  // as the site: site / google reviews with a 1–5 rating (+ the ones approved on the site), never a fixed number
  const rated = SITE.reviews.filter((r) => ["site", "google"].includes(String(r.source)) && Number.isInteger(r.rating) && r.rating! >= 1 && r.rating! <= 5);
  const g = siteRating();
  assert.equal(g.count, rated.length);
  assert.ok(g.rating > 4 && g.rating <= 5);
  const g2 = siteRating([{ rating: 5 }, { rating: 1 }, { rating: 0 }, { rating: 4.5 }]);
  assert.equal(g2.count, rated.length + 2, "approved reviews count; invalid ratings do not");
  assert.equal(g2.rating, Math.round(((rated.reduce((a, r) => a + r.rating!, 0) + 6) / (rated.length + 2)) * 10) / 10);
  const why2 = buildSlides(base(), { ctx: { approved: [{ rating: 5 }] } }).find((s) => s.key === "why")!.html;
  assert.ok(why2.includes(`на основі ${rated.length + 1} відгук`), "the approved site reviews reach the КП");
  const why = buildSlides(base()).find((s) => s.key === "why")!.html;
  assert.ok(why.includes(`на основі ${g.count} відгук`), "«на основі N відгуків», not «у Google · N»");
  assert.ok(!/Google ·/.test(why));
  for (const n of ["Артур", "Віталій К.", "Аліна", "Artur", "Vitalii"]) assert.ok(TEAM_NAME.test(n), n);
  assert.ok(!TEAM_NAME.test("Мартина"));
  for (const lang of ["uk", "pl"] as const) for (const r of pickReviewsV2({ chosen: [], niche: "", lang, n: 3 })) assert.ok(!TEAM_NAME.test(r.t), `${lang}: ${r.t}`);
  assert.equal(latinName("Кароліна"), "Karolina");
  assert.equal(latinName("Мартина"), "Martyna");
  assert.equal(latinName("Пауліна С."), "Paulina S.");
  assert.equal(latinName("Tomasz"), "Tomasz");
});

test("клієнтський текст: без внутрішніх приміток і жаргону, повні речення, пробіли, магазин — «фото товару», заявка під тип", () => {
  assert.equal(clientSentence("роки роботи, кількість об'єктів, бригади — лише те, що підтвердите", "uk", "Цифри компанії"), "Ваші реальні цифри: роки роботи, кількість об'єктів, бригади.");
  assert.equal(clientSentence("Цифри — роки, об'єкти, бригади — лише те, що підтвердите", "uk"), "Ваші реальні цифри: роки, об'єкти, бригади.");
  assert.equal(clientSentence("lata, floty — tylko to, co potwierdzisz", "pl", "Liczby"), "Twoje prawdziwe liczby: lata, floty.");
  assert.equal(clientSentence("окрема сторінка під кожну", "uk"), "Окрема сторінка під кожну.");
  assert.equal(clientSentence("Великий hero з кнопкою (уточнити)", "uk"), "Великий перший екран з кнопкою.");
  assert.equal(clientName("Hero", "uk"), "Перший екран");
  assert.equal(clientName("Hero", "pl"), "Pierwszy ekran");
  assert.equal(clientName("FAQ dla kierowców", "pl"), "Częste pytania dla kierowców");
  assert.equal(fixSpacing("Kalkulator transportu:Gdy zapytań"), "Kalkulator transportu: Gdy zapytań");
  assert.equal(fixSpacing("Сайт,після якого"), "Сайт, після якого");
  assert.equal(fixSpacing("14:02 і 1,5 км"), "14:02 і 1,5 км", "numbers stay");
  assert.match(blockNote("Фото", "uk", true), /^Фото товару/);
  assert.match(blockNote("Роботи", "uk"), /фото робіт/);
  const shop = aiDeck(base({ lead: { ...base().lead, service: "Інтернет-магазин", niche: "одяг" } }, { niche: "одяг", needs: ["фото робіт"], kpDraft: undefined, pages: [{ name: "Головна", blocks: ["Hero", "Фото", "Кошик"] }] }));
  const st = shop.find((s) => s.type === "structure")!.data.items!;
  assert.deepEqual(st.map((x) => x.t), ["Перший екран", "Фото", "Кошик"]);
  assert.match(st[1].d, /^Фото товару/);
  assert.ok(!JSON.stringify(shop).includes("фото робіт"));
  const leads = (s: KpInput) => aiDeck(s).find((x) => x.type === "leads")!.data;
  assert.equal(leads(base({ lead: { ...base().lead, service: "Інтернет-магазин", niche: "одяг" } }, { niche: "одяг" })).big, "Нове замовлення");
  assert.deepEqual(leads(base({ lead: { ...base().lead, service: "Інтернет-магазин", niche: "одяг" } }, { niche: "одяг" })).rows!.map((r) => r.t), ["Товар", "Розмір", "Доставка", "Телефон"]);
  const salon = leads(base({ lead: { ...base().lead, service: "Сайт-візитка", niche: "салон краси", projectName: "Салон «Ліля»" } }, { niche: "салон краси" }));
  assert.equal(salon.big, "Новий запис");
  assert.deepEqual(salon.rows!.slice(0, 2).map((r) => r.t), ["Послуга", "Час"]);
  assert.ok(buildSlides(base({ lead: { ...base().lead, service: "Інтернет-магазин", niche: "одяг" } }, { niche: "одяг" })).find((s) => s.key === "leads")!.html.includes("<b>Нове замовлення</b>"));
});

test("скрипт-перевірка текстів: 5 демо-КП без злиплих слів, обрізаних фраз, приміток і жаргону; ловить старі помилки", async () => {
  const { checkText, checkSentence } = await import("@/lib/kpTextQa");
  const { demoIssues } = await import("../scripts/qa/kp-texts");
  for (const [name, list] of Object.entries(demoIssues())) assert.deepEqual(list, [], name);
  assert.ok(checkText("x", "Kalkulator transportuGdy zapytań").some((i) => i.kind === "glued"));
  assert.ok(checkText("x", "Сайт,після якого").some((i) => i.kind === "space"));
  assert.ok(checkText("x", "Покажемо об'єкти, ціни та").some((i) => i.kind === "cut"));
  assert.ok(checkText("x", "Цифри — лише те, що підтвердите").some((i) => i.kind === "internal"));
  assert.ok(checkText("x", "Hero").some((i) => i.kind === "jargon"));
  assert.equal(checkSentence("x", "окрема сторінка")[0]?.kind, "lowercase");
  assert.deepEqual(checkText("x", "Пишіть у WhatsApp о 14:02, сайт alphadigitalua.com"), []);
  assert.deepEqual(checkText("x", "Пропозиція для БудМайстер Груп", ["БудМайстер Груп"]), []);
});

test("дизайн: ключове слово заголовка — на плашці; обкладинка — скрін найближчого кейсу в рамці браузера", async () => {
  const { markKey } = await import("@/lib/kpDeck");
  assert.equal(markKey("Головна: 7 блоків"), "Головна: <mark>7 блоків</mark>");
  assert.equal(markKey("До 5–7 днів"), "До <mark>5–7 днів</mark>");
  assert.equal(markKey("Сайт, після якого записуються на консультацію"), "Сайт, після якого записуються <mark>на консультацію</mark>");
  assert.equal(markKey("Магазин, де покупець сам знаходить розмір і оплачує"), "Магазин, де покупець сам знаходить розмір і <mark>оплачує</mark>", "a one-letter word stays outside");
  assert.equal(markKey("Свій *ключ* тут"), "Свій <mark>ключ</mark> тут", "the owner marks the word with *…*");
  assert.equal(markKey("<b>"), "&lt;b&gt;");
  const i = base({ lead: { ...base().lead, service: "Корпоративний сайт", niche: "будівництво" } }, { niche: "будівництво" });
  const cover = buildSlides(i, { mode: "print" }).find((s) => s.key === "cover")!.html;
  assert.match(cover, /class="shot"[\s\S]*<img src="https:\/\/[^"]+\/images\//);
  assert.ok(/Львівміськбуд/.test(cover), "the first similar case");
  const css = renderKpHtml(i, { mode: "print" });
  assert.ok(css.includes(".f.d:after") && css.includes("crispEdges"), "the site's pixel band on dark slides");
  assert.ok(css.includes("@media screen and (max-width:760px)") && css.includes(".two,.g4,.g3,.g2,.stats,.row4,.cols,.form,.map,.map.m3,.cov.has{grid-template-columns:1fr}"), "phones: one column");
});
