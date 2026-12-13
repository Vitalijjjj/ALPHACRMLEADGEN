import { test, mock, before, after } from "node:test";
import assert from "node:assert/strict";
import { guessSource, parseIntake } from "@/lib/leadIntakeServer";
import { SITE_FREE_SOURCES, SITE_LEAD_SOURCES } from "@/lib/site";
import { CONTEXT_LEAD_SOURCES } from "@/lib/adsContext";
import { FB_LEAD_SOURCES } from "@/lib/adsFeed";
import { LEAD_SOURCES } from "@/lib/leadOptions";
import { FILTER_FIELDS } from "@/lib/leadFilter";
import { isSiteLead } from "@/lib/leadAttribution";

// The site always sends `source`: Контекст (Google Ads) · Таргет (Facebook / Instagram) · Органіка (search, referral, other unpaid mark) · Прямий (no marks, no referrer).
// «Органіка» and «Прямий» are free channels of the site: site leads, but never Google Ads / Таргет, no spend, no CPL.
before(() => mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-13T12:00:00Z") }));
after(() => mock.timers.reset());

const body = (source: string, extra: Record<string, unknown> = {}) => ({ name: "Тест", phone: "+380931112233", source, site_lead_id: "S-1", ...extra });

test("site sources: the four values, the old two unchanged and in front", () => {
  assert.deepEqual(SITE_LEAD_SOURCES, ["Сайт", "Контекст", "Органіка", "Прямий"]);
  assert.deepEqual(SITE_FREE_SOURCES, ["Органіка", "Прямий"]);
});

test("Google Ads and Таргет source lists are unchanged — the free channels are in neither", () => {
  assert.deepEqual(CONTEXT_LEAD_SOURCES, ["Контекст", "Сайт"]);
  assert.deepEqual(FB_LEAD_SOURCES, ["Таргет"]);
  for (const s of SITE_FREE_SOURCES) {
    assert.ok(!CONTEXT_LEAD_SOURCES.includes(s), `${s} must not be Google Ads`);
    assert.ok(!FB_LEAD_SOURCES.includes(s), `${s} must not be Таргет`);
  }
});

test("webhook: «Органіка» and «Прямий» are accepted and kept as they are", () => {
  for (const s of ["Органіка", "Прямий", "Контекст", "Таргет", "Сайт"]) {
    const x = parseIntake(body(s));
    assert.equal(x.source, s);
    assert.equal(guessSource(x), s);
  }
});

test("webhook: the stated source wins even next to Google marks (nothing is re-guessed)", () => {
  const x = parseIntake(body("Органіка", { gclid: "G1", utm_source: "google", utm_medium: "cpc" }));
  assert.equal(guessSource(x), "Органіка");
  assert.equal(guessSource(parseIntake(body("Прямий", { utm_source: "google" }))), "Прямий");
});

test("webhook: old rules for a payload WITHOUT source are unchanged", () => {
  const g = (extra: Record<string, unknown>) => guessSource(parseIntake({ name: "Т", phone: "+380931112233", ...extra }));
  assert.equal(g({ gclid: "x" }), "Контекст");
  assert.equal(g({ gbraid: "x" }), "Контекст");
  assert.equal(g({ utm_source: "Google" }), "Контекст");
  assert.equal(g({}), "Таргет");
});

test("the source lists of the CRM (cards, filters, dropdowns) offer the new sources, nothing removed", () => {
  const values = LEAD_SOURCES.map((s) => s.value);
  assert.deepEqual(values, ["IG органіка Артур", "IG органіка Вітал", "IG Розсилки", "Таргет", "Автопрозвон", "Мессенджер", "Контекст", "Органіка", "Прямий", "Сарафанне радіо", "Партнерка"]);
  const filter = FILTER_FIELDS.find((f) => f.key === "sources")!;
  for (const s of SITE_FREE_SOURCES) assert.ok(filter.options!.includes(s), `${s} in the «Джерело» filter`);
});

test("new «Органіка» / «Прямий» leads are site leads (GA4 matching, «лише ліди з сайту»); other sources still are not", () => {
  const lead = (source: string | null) => ({ id: "l", createdAt: new Date("2026-12-13T10:00:00Z"), source, tech: {} });
  for (const s of ["Органіка", "Прямий", "органіка", " ПРЯМИЙ ", "Контекст", "Сайт"]) assert.equal(isSiteLead(lead(s)), true, s);
  for (const s of ["Таргет", "IG органіка Артур", "Партнерка", null]) assert.equal(isSiteLead(lead(s)), false, String(s));
  assert.equal(isSiteLead({ ...lead("Таргет"), tech: { site_lead_id: "S-9" } }), true); // a site_lead_id still makes a site lead (as before)
});
