// «Звідки лід» on fixtures: every priority step, certainty, «Очікує GA4», manual choice, the report and the lazy SQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { leadChannel, campaignTypeName, manualChannel, channelReport, periodKey, type ChannelInput } from "@/lib/leadChannel";
import { LEAD_CHANNEL_SQL } from "@/lib/leadChannelSchema";
import { splitSql } from "@/lib/contextSchema";

const now = new Date("2026-12-15T12:00:00Z");
const old = new Date("2026-12-01T10:00:00Z");
const fresh = new Date("2026-12-15T02:00:00Z");
const ga4 = (level: number, o: Partial<NonNullable<ChannelInput["attr"]>> = {}) => ({ level, sourceMedium: "", campaign: "", adsCampaignType: "", landingPage: "", device: "", city: "", ...o });
const ch = (o: Partial<ChannelInput>) => leadChannel({ createdAt: old, cf: {}, now, ...o });

test("1) GA4 level 3 / 1: campaign type, campaign, source / medium, device, city; level 3 «Точно», level 1 «Оцінка»", () => {
  const a = ch({ attr: ga4(3, { adsCampaignType: "Performance Max", campaign: "PMax UA", sourceMedium: "google / cpc", landingPage: "/kontakty", device: "mobile", city: "Kyiv" }), cf: { gclid: "x" } });
  assert.equal(a.channel, "Google Ads"); assert.equal(a.campaignType, "Performance Max"); assert.equal(a.campaign, "PMax UA");
  assert.equal(a.certainty, "exact"); assert.equal(a.device, "mobile"); assert.equal(a.city, "Kyiv"); assert.equal(a.landing, "/kontakty");
  assert.deepEqual(a.labels, ["GA4 рівень 3"]);
  const b = ch({ attr: ga4(1, { adsCampaignType: "Search", sourceMedium: "google / cpc" }) });
  assert.equal(b.certainty, "estimate"); assert.equal(b.campaignType, "Search");
  // GA4 says google / cpc without a type → Google Ads, type unknown
  assert.equal(ch({ attr: ga4(3, { sourceMedium: "google / cpc", adsCampaignType: "(not set)" }) }).campaignType, "тип невідомий");
  assert.equal(ch({ attr: ga4(3, { sourceMedium: "facebook / paid" }) }).channel, "Meta (Таргет)");
  const org = ch({ attr: ga4(1, { sourceMedium: "google / organic" }) });
  assert.equal(org.channel, "Органіка / реферал"); assert.equal(org.domain, "google"); assert.equal(org.certainty, "estimate");
  assert.equal(ch({ attr: ga4(3, { sourceMedium: "(direct) / (none)" }) }).channel, "Прямий / невідомо");
  assert.equal(ch({ attr: ga4(3, { sourceMedium: "(direct) / (none)" }) }).certainty, "exact");
});

test("level 2 (labels) / 0 of GA4 do not decide: the lead's own marks do", () => {
  assert.equal(ch({ attr: ga4(2, { adsCampaignType: "Search" }), cf: { fbclid: "f" } }).channel, "Meta (Таргет)");
  assert.equal(ch({ attr: ga4(0), cf: {} }).certainty, "unknown");
});

test("2) campaignid → GAdsDaily name and type; 3) gclid / gbraid / wbraid → type unknown", () => {
  const a = ch({ cf: { campaignid: "123", keyword: "сайт під ключ", landing_page: "https://alpha.example/uk/" }, gads: { campaignName: "Search UA", channel: "SEARCH" } });
  assert.deepEqual([a.channel, a.campaignType, a.campaign, a.keyword, a.certainty], ["Google Ads", "Search", "Search UA", "сайт під ключ", "labels"]);
  assert.equal(ch({ cf: { campaignid: "1" }, gads: { campaignName: "P", channel: "PERFORMANCE_MAX" } }).campaignType, "Performance Max");
  assert.equal(ch({ cf: { campaignid: "1" }, gads: { campaignName: "D", channel: "DEMAND_GEN" } }).campaignType, "Demand Gen");
  assert.equal(ch({ cf: { campaignid: "404" } }).campaignType, "тип невідомий"); // id not in GAdsDaily
  for (const k of ["gclid", "gbraid", "wbraid"]) {
    const r = ch({ cf: { [k]: "x", utm_campaign: "brand" } });
    assert.deepEqual([r.channel, r.campaignType, r.campaign, r.labels[0]], ["Google Ads", "тип невідомий", "brand", k]);
  }
});

test("4) Meta: fbclid, utm_source facebook / instagram, a Facebook lead form", () => {
  assert.equal(ch({ cf: { fbclid: "x" } }).channel, "Meta (Таргет)");
  assert.equal(ch({ cf: { utm_source: "Instagram", utm_campaign: "Reels" } }).campaign, "Reels");
  assert.equal(ch({ cf: { utm_source: "fb" } }).channel, "Meta (Таргет)");
  assert.deepEqual(ch({ cf: { meta_lead_id: "1", campaign_name: "Leads UA" } }).labels, ["форма Facebook"]);
});

test("5) utm without ads / referrer → «Органіка / реферал» with the domain; 6) nothing → «Прямий / невідомо», fresh site lead → «Очікує GA4»", () => {
  const a = ch({ cf: { utm_source: "newsletter", utm_medium: "email" } });
  assert.deepEqual([a.channel, a.domain, a.sourceMedium], ["Органіка / реферал", "newsletter", "newsletter / email"]);
  assert.equal(ch({ cf: { referrer: "https://www.google.com/search?q=x" } }).domain, "google.com");
  assert.equal(ch({ cf: { referrer: "not a url at all %%" } }).channel, "Прямий / невідомо");
  assert.equal(ch({}).certainty, "unknown");
  assert.equal(ch({ createdAt: fresh, siteLead: true }).certainty, "pending");
  assert.equal(ch({ createdAt: fresh, siteLead: false }).certainty, "unknown");
  assert.equal(ch({ createdAt: new Date(now.getTime() - 49 * 3_600_000), siteLead: true }).certainty, "unknown");
});

test("campaign type names, manual choice", () => {
  assert.equal(campaignTypeName("VIDEO"), "Video"); assert.equal(campaignTypeName("Display"), "Display"); assert.equal(campaignTypeName("(not set)"), "");
  assert.deepEqual(manualChannel("Google Ads", "Search"), { channel: "Google Ads", campaignType: "Search", certainty: "manual" });
  assert.deepEqual(manualChannel("Google Ads", "???"), { channel: "Google Ads", campaignType: "тип невідомий", certainty: "manual" });
  assert.deepEqual(manualChannel("Meta (Таргет)", "Search"), { channel: "Meta (Таргет)", campaignType: "", certainty: "manual" });
  assert.equal(manualChannel("Telegram"), null);
});

test("report: week (Monday, Kyiv) / month; leads, wins; «Оцінка» and «Невідомо» counted apart", () => {
  assert.equal(periodKey(new Date("2026-12-13T22:30:00Z"), "week"), "2026-12-14"); // Monday 00:30 Kyiv
  assert.equal(periodKey(new Date("2026-12-13T21:30:00Z"), "week"), "2026-12-07"); // Sunday 23:30 Kyiv
  assert.equal(periodKey(new Date("2026-12-13T21:30:00Z"), "month"), "2026-12");
  const rows = channelReport([
    { createdAt: new Date("2026-12-14T10:00:00Z"), won: true, channel: "Google Ads", campaignType: "Search", certainty: "exact" },
    { createdAt: new Date("2026-12-15T10:00:00Z"), won: false, channel: "Google Ads", campaignType: "Search", certainty: "estimate" },
    { createdAt: new Date("2026-12-15T11:00:00Z"), won: false, channel: "Прямий / невідомо", campaignType: "", certainty: "pending" },
    { createdAt: new Date("2026-12-08T10:00:00Z"), won: false, channel: "Meta (Таргет)", campaignType: "", certainty: "labels" },
  ], "week");
  assert.deepEqual(rows.map((r) => [r.period, r.channel, r.leads, r.wins, r.estimate, r.unknown]), [
    ["2026-12-14", "Google Ads", 2, 1, 1, 0],
    ["2026-12-14", "Прямий / невідомо", 1, 0, 0, 1],
    ["2026-12-07", "Meta (Таргет)", 1, 0, 0, 0],
  ]);
});

test("lazy SQL = the migration file byte for byte; a new table only", () => {
  assert.equal(LEAD_CHANNEL_SQL, readFileSync("prisma/migrations/20261215120000_lead_channel/migration.sql", "utf8"));
  const st = splitSql(LEAD_CHANNEL_SQL);
  assert.ok(st.every((s) => /^CREATE (TABLE|INDEX) IF NOT EXISTS/.test(s)), st.join("\n"));
});

test("no marks → channel from «Джерело» («З джерела»); marks win, a disagreement is flagged", async () => {
  const { leadChannel, withSource, sourceMismatch, channelFromSource, sourcesForChannel, CERTAINTY } = await import("@/lib/leadChannel");
  const now = new Date("2026-12-17T12:00:00Z");
  const old = new Date("2026-12-01T10:00:00Z");
  const c = (source: string | null, cf: Record<string, unknown> = {}) => leadChannel({ createdAt: old, source, cf, now });
  // Dato-like: Таргет with no marks
  const dato = c("Таргет");
  assert.deepEqual([dato.channel, dato.certainty, CERTAINTY[dato.certainty]], ["Meta (Таргет)", "source", "З джерела"]);
  assert.deepEqual([c("Контекст").channel, c("Контекст").campaignType, c("Сайт").channel], ["Google Ads", "тип невідомий", "Google Ads"]);
  assert.deepEqual([c("Органіка").channel, c("Прямий").channel], ["Органіка", "Прямий"]);
  assert.deepEqual([c("Партнерка").channel, c("Партнерка").certainty, c("Рекомендація").channel], ["Партнерка", "source", "Рекомендація"]);
  // nothing at all → «Прямий / невідомо», «Невідомо»
  assert.deepEqual([c(null).channel, c("  ").certainty], ["Прямий / невідомо", "unknown"]);
  // utm facebook → by marks, even when «Джерело» says otherwise; the disagreement is flagged, agreement is not
  const fb = c("Контекст", { utm_source: "facebook" });
  assert.deepEqual([fb.channel, CERTAINTY[fb.certainty]], ["Meta (Таргет)", "За мітками"]);
  assert.equal(sourceMismatch(fb, "Контекст"), "Контекст");
  assert.equal(sourceMismatch(fb, "Таргет"), null);
  assert.equal(sourceMismatch(c("Партнерка", { utm_source: "facebook" }), "Партнерка"), null); // a partner may well have utm
  assert.equal(sourceMismatch(dato, "Таргет"), null);
  // a stored «Невідомо» is read with the source; manual / marks stay as they are
  assert.deepEqual(withSource({ channel: "Прямий / невідомо", campaignType: "", certainty: "unknown" as const }, "Таргет"), { channel: "Meta (Таргет)", campaignType: "", certainty: "source", labels: ["Джерело"], domain: "" });
  assert.equal(withSource({ channel: "Google Ads", campaignType: "Search", certainty: "labels" as const }, "Таргет").channel, "Google Ads");
  assert.equal(withSource({ channel: "Прямий / невідомо", campaignType: "", certainty: "unknown" as const }, "").certainty, "unknown");
  assert.equal(channelFromSource("контекст"), "Google Ads");
  assert.deepEqual([sourcesForChannel("Google Ads"), sourcesForChannel("Органіка / реферал"), sourcesForChannel("Партнерка")], [["Контекст", "Сайт"], [], ["Партнерка"]]);
});

test("«З джерела» never writes back into «Джерело»", async () => {
  const { sourceFromChannel } = await import("@/lib/cardSimple");
  assert.equal(sourceFromChannel({ channel: "Meta (Таргет)", certainty: "source" }), null);
  assert.equal(sourceFromChannel({ channel: "Meta (Таргет)", certainty: "labels" }), "Таргет");
});

test("repeat inquiries: no own marks → the latest marked inquiry; both marked and different → «повторно: …»", async () => {
  const { leadChannel, withInquiry } = await import("@/lib/leadChannel");
  const now = new Date("2026-12-17T12:00:00Z");
  const at = new Date("2026-12-01T10:00:00Z");
  const c = (source: string | null, cf: Record<string, unknown> = {}) => leadChannel({ createdAt: at, source, cf, now });
  const inqFb = c(null, { utm_source: "facebook" });
  const a = withInquiry(c("Контекст"), inqFb);
  assert.deepEqual([a.c.channel, a.c.certainty, a.c.fromInquiry, a.repeat], ["Meta (Таргет)", "labels", true, null]);
  const b = withInquiry(c("Контекст", { gclid: "x" }), inqFb);
  assert.deepEqual([b.c.channel, b.c.certainty, b.c.fromInquiry, b.repeat], ["Google Ads", "labels", undefined, "Meta (Таргет)"]);
  assert.equal(withInquiry(c("Таргет", { fbclid: "x" }), inqFb).repeat, null); // same channel — nothing to say
  assert.equal(withInquiry(c(null), c(null)).c.certainty, "unknown"); // an inquiry with no marks changes nothing
  const manual = { ...c("Контекст"), certainty: "manual" as const, manual: true };
  assert.equal(withInquiry(manual, inqFb).c.channel, "Google Ads");
});
