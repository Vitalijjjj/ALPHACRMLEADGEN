// Block 1 (night 17.12): «Звідки» shows everything found; the webhook keeps scroll / form keys; certainty levels on a fixture set.
import { test, mock, before, after } from "node:test";
import assert from "node:assert/strict";
import { originView, howFound, fromComment, matchTypeName } from "@/lib/leadOrigin";
import { parseIntake } from "@/lib/leadIntakeServer";
import { matchLeads, type AttrEvent, type AttrLead } from "@/lib/leadAttribution";
import { leadChannel, CERTAINTY } from "@/lib/leadChannel";

before(() => mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T12:00:00Z") }));
after(() => mock.timers.reset());

test("originView: every fact in order, nothing personal, gclid yes/no, matchtype in words", () => {
  const v = originView({
    cf: { utm_source: "google", utm_medium: "cpc", utm_campaign: "search_ua", utm_term: "сайт під ключ", utm_content: "ad1", gclid: "Cj0", keyword: "сайт під ключ", matchtype: "p",
      landing_page: "https://a.ua/landing", page_url: "https://a.ua/landing?gclid=Cj0", site_form: "Квіз", site_place: "Кнопка в шапці", max_scroll_pct: "75", time_on_page: "42" },
    comment: "Форма: інша\nБюджет: 1000",
    attr: { level: 3, method: "site_lead_id", deltaSec: -20, landingPage: "/", device: "mobile", city: "Lviv", sourceMedium: "google / cpc", campaign: "Search UA" },
    eventPage: "/contacts",
    channel: { channel: "Google Ads", campaignType: "Search", campaign: "Search UA", certainty: "exact" },
  });
  const m = Object.fromEntries(v.rows);
  assert.equal(m["Канал"], "Google Ads · Search");
  assert.equal(m["Кампанія"], "Search UA");
  assert.equal(m["gclid"], "так");
  assert.equal(m["Ключове слово"], "сайт під ключ (фразова)");
  assert.equal(m["Лендинг (перша сторінка)"], "https://a.ua/landing");
  assert.equal(m["Сторінка заявки"], "/contacts"); // the GA4 event's page wins over page_url
  assert.equal(m["Форма"], "Квіз"); // site_form wins over the comment
  assert.equal(m["Звідки на сайті"], "Кнопка в шапці");
  assert.equal(m["Пристрій"], "mobile");
  assert.equal(m["Місто (GA4)"], "Lviv");
  assert.equal(m["Глибина скролу"], "75%");
  assert.equal(m["Час на сторінці"], "42 с");
  assert.equal(v.how, "за ID заявки сайту (site_lead_id)");
  assert.deepEqual(v.rows.map(([k]) => k), ["Канал", "Кампанія", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "Ключове слово",
    "Лендинг (перша сторінка)", "Сторінка заявки", "Форма", "Звідки на сайті", "Пристрій", "Місто (GA4)", "GA4 джерело / канал", "Глибина скролу", "Час на сторінці"]);
});

test("originView: older lead — «Форма» / «Звідки на сайті» from the comment; empty facts are left out", () => {
  const v = originView({ cf: { page_url: "https://a.ua/" }, comment: "Як зв’язатися: Telegram\nФорма: Головна форма\nЗвідки на сайті: Футер", attr: null, channel: null });
  const m = Object.fromEntries(v.rows);
  assert.equal(m["Форма"], "Головна форма");
  assert.equal(m["Звідки на сайті"], "Футер");
  assert.equal(m["gclid"], "ні");
  assert.equal(m["utm_source"], undefined);
  assert.equal(v.how, "ще не звірено з GA4");
  assert.equal(fromComment("форма:  X ", "Форма"), "X");
  assert.equal(matchTypeName("e"), "точна");
  assert.equal(matchTypeName("BROAD"), "широка");
});

test("howFound: id / labels / time ±3 min with the delta / ambiguous / none / manual", () => {
  const a = (method: string, deltaSec: number | null = null) => ({ level: 1, method, deltaSec, landingPage: "", device: "", city: "", sourceMedium: "", campaign: "" });
  assert.equal(howFound(a("gclid")), "за мітками (gclid)");
  assert.equal(howFound(a("utm")), "за мітками (utm)");
  assert.equal(howFound(a("time", -40)), "за часом ±3 хв (подія GA4 −40 с від заявки)");
  assert.equal(howFound(a("time", 75)), "за часом ±3 хв (подія GA4 +75 с від заявки)");
  assert.match(howFound(a("ambiguous")), /кілька заявок/);
  assert.equal(howFound(a("none")), "у GA4 не знайдено");
  assert.equal(howFound(a("time", 5), true), "вручну (менеджер)");
});

test("webhook: scroll / time keys are kept as technical fields; «Форма» / «Звідки на сайті» stay in the comment and are copied", () => {
  const r = parseIntake({ name: "Тест", phone: "+380990000001", source: "Контекст", site_lead_id: "s1", max_scroll_pct: "80", scroll_depth: "3/4", time_on_page: "55",
    "Форма": "Квіз", "Звідки на сайті": "Кнопка в шапці", "Ніша": "Будівництво" });
  assert.equal(r.tech.max_scroll_pct, "80");
  assert.equal(r.tech.scroll_depth, "3/4");
  assert.equal(r.tech.time_on_page, "55");
  assert.equal(r.tech.site_form, "Квіз");
  assert.equal(r.tech.site_place, "Кнопка в шапці");
  assert.deepEqual(r.answers.map(([k]) => k), ["Форма", "Звідки на сайті"]); // the comment text is unchanged («Ніша» has its own field)
  // a payload without them: no new keys
  const old = parseIntake({ name: "Тест", phone: "+380990000001", "Побажання": "сайт" });
  for (const k of ["max_scroll_pct", "scroll_depth", "time_on_page", "site_form", "site_place"]) assert.equal(old.tech[k], undefined, k);
});

// ── certainty on a fixture set: what the CRM can and cannot say today ──
const at = (s: string) => new Date(s);
const L = (id: string, iso: string, source: string, tech: Record<string, string> = {}): AttrLead => ({ id, createdAt: at(iso), source, tech });
const E = (key: string, dhm: string, o: Partial<AttrEvent> = {}): AttrEvent =>
  ({ key, dhm, siteLeadId: "", count: 1, sourceMedium: "google / cpc", campaign: "Search UA", adsCampaignType: "Search", landingPage: "/", device: "mobile", city: "Kyiv", ...o });

export const FIXTURE_LEADS: AttrLead[] = [
  // the site sends site_lead_id and GA4 has the lead_id dimension → «Точно» (not possible on prod yet — see the report)
  L("exact1", "2026-12-15T10:00:30Z", "Контекст", { site_lead_id: "s-1" }),
  // gclid / utm only → «За мітками»
  L("gclid1", "2026-12-15T11:00:00Z", "Контекст", { gclid: "Cj0" }),
  L("utm1", "2026-12-15T11:30:00Z", "Органіка", { utm_source: "bing", utm_medium: "organic" }),
  // one GA4 event within ±3 min → «Оцінка»
  L("time1", "2026-12-15T12:00:20Z", "Контекст"),
  L("time2", "2026-12-15T13:10:00Z", "Сайт"),
  // two events in the window → ambiguous; nothing in the window → unknown
  L("amb1", "2026-12-15T14:00:00Z", "Контекст"),
  L("none1", "2026-12-15T15:00:00Z", "Прямий"),
  // Facebook lead form → not a site lead, channel by its marks
  L("fb1", "2026-12-15T16:00:00Z", "Таргет", { meta_lead_id: "m1" }),
];
// GA4 is in Europe/Kiev: dateHourMinute is Kyiv wall time (UTC+2 in December)
export const FIXTURE_EVENTS: AttrEvent[] = [
  E("e-exact", "202612151200", { siteLeadId: "s-1" }),
  E("e-time1", "202612151401"),
  E("e-time2", "202612151509", { device: "desktop", city: "Lviv", adsCampaignType: "Performance Max", campaign: "PMax" }),
  E("e-amb-a", "202612151559"),
  E("e-amb-b", "202612151601", { campaign: "Other" }),
];

test("fixtures: certainty levels (used in the night report)", () => {
  const now = at("2026-12-18T12:00:00Z"); // > 48 h later: nothing is «Очікує GA4» any more
  const site = FIXTURE_LEADS.filter((l) => l.source !== "Таргет");
  const attrs = matchLeads({ leads: site, events: FIXTURE_EVENTS, stored: [], siteLeadOwners: new Map([["s-1", "exact1"]]), tz: "Europe/Kiev", now });
  const by = new Map(attrs.map((a) => [a.leadId, a]));
  assert.deepEqual(attrs.map((a) => [a.leadId, a.level, a.method]), [
    ["exact1", 3, "site_lead_id"], ["gclid1", 2, "gclid"], ["utm1", 2, "utm"], ["time1", 1, "time"], ["time2", 1, "time"], ["amb1", 0, "ambiguous"], ["none1", 0, "none"],
  ]);
  const counts: Record<string, number> = {};
  for (const l of FIXTURE_LEADS) {
    const c = leadChannel({ createdAt: l.createdAt, source: l.source, cf: l.tech, attr: by.get(l.id) ?? null, siteLead: l.source !== "Таргет", now });
    counts[CERTAINTY[c.certainty]] = (counts[CERTAINTY[c.certainty]] ?? 0) + 1;
  }
  console.log("certainty on fixtures:", JSON.stringify(counts));
  // no marks but a «Джерело» (Контекст / Таргет …) → the channel from the source, «З джерела» (not «Невідомо»)
  assert.deepEqual(counts, { "Точно": 1, "За мітками": 3, "Оцінка": 2, "З джерела": 2 });
});
