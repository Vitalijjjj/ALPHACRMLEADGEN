import { test, mock, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { guessSource, parseIntake } from "@/lib/leadIntakeServer";
import { SITE_TECH_KEYS } from "@/lib/leadIntake";

// parseIntake checks «not in the future / not older than a year» against now → freeze the clock
before(() => mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-11T12:00:00Z") }));
after(() => mock.timers.reset());

type Golden = { name: string; out: Record<string, unknown> & { tech: Record<string, string> } };
const payloads = JSON.parse(readFileSync("tests/fixtures/intake-payloads.json", "utf8")) as { name: string; body: Record<string, unknown> }[];
// produced by parseIntake BEFORE the site keys were added (commit main@4add58c)
const golden = JSON.parse(readFileSync("tests/fixtures/intake-golden.json", "utf8")) as Golden[];
const run = (body: Record<string, unknown>) => { const r = parseIntake(body); return { ...r, at: r.at ? r.at.toISOString() : null }; };
const NEW = new Set<string>(SITE_TECH_KEYS);

for (const g of golden) {
  test(`compat: «${g.name}» parses as before`, () => {
    const body = payloads.find((p) => p.name === g.name)!.body;
    const now = run(body);
    // the only allowed difference: a site key that is literally in the payload is now also kept on its own
    const extra = Object.keys(now.tech).filter((k) => !(k in g.out.tech));
    for (const k of extra) {
      assert.ok(NEW.has(k), `unexpected new tech key ${k}`);
      assert.ok(Object.keys(body).some((b) => b.toLowerCase() === k), `${k} not in the payload`);
    }
    const strip = Object.fromEntries(Object.entries(now.tech).filter(([k]) => !extra.includes(k)));
    assert.deepEqual(JSON.parse(JSON.stringify({ ...now, tech: strip })), g.out); // as stored in the golden file
  });
}

test("compat: Facebook lead_id still means meta_lead_id", () => {
  assert.equal(run({ name: "x", phone: "0501112233", lead_id: "777" }).tech.meta_lead_id, "777");
  assert.equal(run({ name: "x", phone: "0501112233", leadgen_id: "778" }).tech.meta_lead_id, "778");
  assert.equal(run({ name: "x", phone: "0501112233", lead_id: "777" }).tech.site_lead_id, undefined);
});

test("compat: referrer / landing still fill page_url when page_url is absent", () => {
  assert.equal(run({ name: "x", referrer: "https://google.com/" }).tech.page_url, "https://google.com/");
  assert.equal(run({ name: "x", landing: "/promo" }).tech.page_url, "/promo");
  const both = run({ name: "x", page_url: "https://a.ua/p", referrer: "https://google.com/", landing_page: "https://a.ua/l" });
  assert.equal(both.tech.page_url, "https://a.ua/p");
  assert.equal(both.tech.referrer, "https://google.com/");
  assert.equal(both.tech.landing_page, "https://a.ua/l");
});

const SITE = {
  name: "Сайт", phone: "+380931112233", source: "Контекст",
  site_lead_id: "sl_8f2c", gclid: "Cj0K", gbraid: "GB1", wbraid: "WB1", campaignid: "24383067300", adgroupid: "196716920610",
  keyword: "розробка сайту", matchtype: "e", landing_page: "https://alphadigitalua.com/landing", referrer: "https://www.google.com/",
  ga_client_id: "123456789.1765000000", page_url: "https://alphadigitalua.com/landing?gclid=Cj0K",
  utm_source: "google", utm_medium: "cpc", utm_campaign: "search", utm_term: "сайт", utm_content: "ad1",
  lead_date: "2026-12-10", lead_time: "14:35",
  max_scroll_pct: "60", scroll_depth: "2/3", time_on_page: "35", // the site may send these later (night 17.12)
};

test("site payload: every new key lands in tech, nothing in the comment", () => {
  const r = run(SITE);
  for (const k of SITE_TECH_KEYS) assert.equal(r.tech[k], String(SITE[k as keyof typeof SITE]), k);
  for (const k of ["gclid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "page_url"]) assert.ok(r.tech[k], k);
  assert.deepEqual(r.answers, []);
});

test("site payload: lead_date + lead_time (Kyiv) win over created_time", () => {
  assert.equal(run(SITE).at, "2026-12-10T12:35:00.000Z");
  assert.equal(run({ ...SITE, created_time: "2026-12-01T10:00:00Z" }).at, "2026-12-10T12:35:00.000Z");
  // invalid / future / partial → created_time as before
  assert.equal(run({ ...SITE, lead_time: "25:99", created_time: "2026-12-01T10:00:00Z" }).at, "2026-12-01T10:00:00.000Z");
  assert.equal(run({ ...SITE, lead_date: "2026-12-12", created_time: "2026-12-01T10:00:00Z" }).at, "2026-12-01T10:00:00.000Z");
  const noTime: Record<string, unknown> = { ...SITE };
  delete noTime.lead_time;
  assert.equal(run({ ...noTime, created_time: "2026-12-01T10:00:00Z" }).at, "2026-12-01T10:00:00.000Z");
});

test("source guess: gbraid / wbraid → «Контекст» (old rules unchanged)", () => {
  const g = (tech: Record<string, string>) => guessSource({ tech, answers: [] });
  assert.equal(g({ gbraid: "x" }), "Контекст");
  assert.equal(g({ wbraid: "x" }), "Контекст");
  assert.equal(g({ gclid: "x" }), "Контекст");
  assert.equal(g({ utm_source: "Google" }), "Контекст");
  assert.equal(g({ fbclid: "x" }), "Таргет");
  assert.equal(g({}), "Таргет");
});

test("formNote: one note with the Meta form answers, no phone; empty when nothing to say", async () => {
  const { formNote } = await import("@/lib/leadIntakeServer");
  const x = parseIntake({ full_name: "Тест Тестович", PHONE: "+380990000001", "який_у_вас_бюджет?": "200€", "який_у_вас_бізнес": "барбершоп", "коли_потрібен_сайт": "за_місяць", meta_lead_id: "1234567890" });
  const n = formNote(x);
  assert.match(n, /^Відповіді з форми Meta/);
  assert.match(n, /Ім'я: Тест Тестович/);
  assert.match(n, /Бюджет: 200€/);
  assert.match(n, /Бізнес: барбершоп/);
  assert.match(n, /Коли потрібен сайт: /);
  assert.ok(!n.includes("0990000001"));
  assert.equal(formNote(parseIntake({ phone: "+380990000001" })), "");
});
