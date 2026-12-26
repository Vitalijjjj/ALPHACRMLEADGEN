// «Мова КП»: default from the site page of the request, the owner's choice wins, all 10 slides + buttons in 4 languages,
// facts from the conversation are never translated — the card warns «частина даних не цією мовою».
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_KP, KP_LANGS, kpForeignFields, kpLangOf, kpPrice, siteLangOf, type KpInput, type KpLang } from "@/lib/kp";
import { buildSlides, renderKpHtml } from "@/lib/kpDeck";

test("the default language of the КП is the site page of the request, else Ukrainian; the owner's choice wins", () => {
  assert.equal(siteLangOf("https://www.alphadigitalua.com/pl/landing"), "pl");
  assert.equal(siteLangOf("https://www.alphadigitalua.com/en/"), "en");
  assert.equal(siteLangOf("https://www.alphadigitalua.com/ru"), "ru");
  assert.equal(siteLangOf("https://www.alphadigitalua.com/landing"), "uk");
  assert.equal(siteLangOf("/pl/shop"), "pl");
  assert.equal(siteLangOf("https://www.alphadigitalua.com/plans"), "uk", "/plans is not Polish");
  assert.equal(siteLangOf(""), null);
  assert.equal(siteLangOf(undefined), null);
  assert.deepEqual(kpLangOf({ page_url: "https://www.alphadigitalua.com/pl/" }), { lang: "pl", auto: true });
  assert.deepEqual(kpLangOf({ landing_page: "https://www.alphadigitalua.com/en/shop" }), { lang: "en", auto: true });
  assert.deepEqual(kpLangOf({}), { lang: "uk", auto: true });
  assert.deepEqual(kpLangOf(null), { lang: "uk", auto: true });
  assert.deepEqual(kpLangOf({ page_url: "https://www.alphadigitalua.com/pl/", kp_lang: "en" }), { lang: "en", auto: false });
  assert.deepEqual(kpLangOf({ kp_lang: "de" }), { lang: "uk", auto: true }, "unknown language ignored");
});

const base = (lang: KpLang, facts: KpInput["facts"] = {}): KpInput => ({
  slug: "A".repeat(40), lang, date: new Date("2026-12-25T10:00:00Z"), settings: { ...DEFAULT_KP, telegram: "alphadigital", whatsapp: "380000000000" },
  lead: { name: "Anna", projectName: "Dental Plus", amount: 900, currency: "EUR", service: "Landing page", projectDeadline: "3 weeks" },
  facts: { summary: "A landing page for a dental clinic.", needs: ["More bookings"], pages: [{ name: "Home", blocks: ["Hero", "Prices"] }], ...facts },
});

test("КП v2: the slides and the buttons exist in all 4 languages; no Ukrainian UI text leaks into pl / en", () => {
  const want: Record<KpLang, string[]> = {
    uk: ["Пропозиція для", "Ідея", "Схожі проєкти", "Заявка прилітає в Telegram", "Чотири кроки", "Починаємо з 50 €", "Обговорити", "До 21 дня"],
    pl: ["Oferta dla", "Pomysł", "Podobne projekty", "Zapytanie trafia na Telegram", "Cztery kroki", "Zaczynamy od 50 €", "Omówić", "Zobacz więcej projektów", "Do 21 dni"],
    en: ["Proposal for", "Idea", "Similar projects", "Enquiries land in Telegram", "Four steps", "We start with €50", "Discuss", "See more projects", "Up to 21 days"],
    ru: ["Предложение для", "Идея", "Похожие проекты", "Заявка прилетает в Telegram", "Четыре шага", "Начинаем с 50 €", "Обсудить", "До 21 дня"],
  };
  for (const lang of KP_LANGS) {
    const i = base(lang);
    const keys = buildSlides(i).map((s) => s.key);
    assert.deepEqual(keys, ["cover", "idea", "structure", "cases", "leads", "why", "timeline", "price", "payment", "start"], lang);
    const html = renderKpHtml(i).replace(/<\/?mark>/g, "");
    assert.match(html, new RegExp(`<html lang="${lang}">`));
    for (const w of want[lang]) assert.ok(html.includes(w.replace("'", "&#39;")) || html.includes(w), `${lang}: ${w}`);
  }
  for (const lang of ["pl", "en"] as const) {
    const html = renderKpHtml(base(lang));
    const ui = html.replace(/<blockquote>[\s\S]*?<\/blockquote>/g, "").replace(/<a class="case"[\s\S]*?<\/a>/g, "").replace(/<figure class="shot">[\s\S]*?<\/figure>/g, "");
    // the reviews and case names are real site content (kept verbatim); everything else is in the КП language
    assert.ok(!/[\u0400-\u04FF]/.test(ui.replace(/<script>[\s\S]*<\/script>/, "")), `${lang}: Cyrillic outside reviews / cases`);
  }
});

test("the price speaks the КП language («від / od / from», UAH)", () => {
  const card = (lang: KpLang) => kpPrice({ lang, lead: { name: "X", service: "Сайт-візитка" }, facts: {} });
  assert.equal(card("uk"), "від 200 €");
  assert.equal(card("pl"), "od 200 €");
  assert.equal(card("en"), "from 200 €");
  assert.equal(card("ru"), "от 200 €");
  assert.equal(kpPrice({ lang: "en", lead: { name: "X", amount: 25000, currency: "UAH" }, facts: {} }), "25,000 UAH");
  assert.match(kpPrice({ lang: "uk", lead: { name: "X", amount: 25000, currency: "UAH" }, facts: {} }), /^25\s000 грн$/);
});

test("«частина даних не цією мовою»: conversation facts are checked, never translated; the client's name is not checked", () => {
  assert.deepEqual(kpForeignFields(base("en")), []);
  const uaFacts = { summary: "Лендинг для стоматології з записом онлайн.", needs: ["Більше записів"], deadline: "3 тижні" };
  assert.deepEqual(kpForeignFields(base("pl", uaFacts)), ["задача", "цілі", "терміни"]);
  assert.deepEqual(kpForeignFields({ ...base("en"), lead: { ...base("en").lead, projectName: "Квіткова Лавка" } }), [], "the name is a name");
  assert.ok(kpForeignFields(base("uk", { summary: "Нужен сайт для клиники, чтобы было больше записей." })).includes("задача"), "Russian text in a uk КП");
  assert.ok(kpForeignFields(base("ru", { summary: "Потрібен сайт для клініки." })).includes("задача"), "Ukrainian text in a ru КП");
  // the facts stay as they are in the page — no automatic translation
  assert.ok(renderKpHtml(base("pl", uaFacts)).includes("Лендинг для стоматології з записом онлайн."));
});
