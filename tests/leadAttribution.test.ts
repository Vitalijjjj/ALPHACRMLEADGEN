import { test } from "node:test";
import assert from "node:assert/strict";
import {
  inWindow, isSiteLead, leadMoment, matchLeads, needsCheck,
  type AttrEvent, type AttrLead, type Attribution,
} from "@/lib/leadAttribution";

const K = "Europe/Kyiv";
const NOW = new Date("2026-12-11T12:00:00Z");
const lead = (id: string, createdAt: string, tech: AttrLead["tech"] = {}, source: string | null = "Контекст"): AttrLead =>
  ({ id, createdAt: new Date(createdAt), source, tech });
const ev = (key: string, dhm: string, x: Partial<AttrEvent> = {}): AttrEvent => ({
  key, dhm, siteLeadId: "", count: 1, sourceMedium: "google / cpc", campaign: "Сайти", adsCampaignType: "Search",
  landingPage: "/", device: "mobile", city: "Kyiv", ...x,
});
const run = (leads: AttrLead[], events: AttrEvent[], stored: Attribution[] = [], owners: [string, string][] = [], tz = K) =>
  matchLeads({ leads, events, stored, siteLeadOwners: new Map(owners), tz, now: NOW });
const row = (leadId: string, level: 0 | 1 | 2 | 3, ga4Key: string | null, method = "time"): Attribution => ({
  leadId, level, method, ga4Key, deltaSec: 0, sourceMedium: "", campaign: "", adsCampaignType: "", landingPage: "", device: "", city: "",
  matchedAt: new Date("2026-12-09T00:00:00Z"), checkedAt: new Date("2026-12-09T00:00:00Z"),
});

// 2026-12-11 10:00 Kyiv (winter, UTC+2) = 08:00Z
const T = "2026-12-11T08:00:00Z";

test("only site leads: «Контекст» / «Сайт» (any case) or a site_lead_id", () => {
  assert.ok(isSiteLead(lead("a", T)));
  assert.ok(isSiteLead(lead("a", T, {}, " сайт ")));
  assert.ok(isSiteLead(lead("a", T, { site_lead_id: "S1" }, "Таргет")));
  assert.ok(!isSiteLead(lead("a", T, {}, "Таргет")));
  assert.ok(!isSiteLead(lead("a", T, {}, null)));
});

test("level 3: the event carries the lead's site_lead_id — wins even far from the lead moment", () => {
  const [r] = run([lead("a", T, { site_lead_id: "S1", gclid: "G" })], [ev("e1", "202612110930", { siteLeadId: "S1" }), ev("e2", "202612111000")]);
  assert.equal(r.level, 3); assert.equal(r.method, "site_lead_id"); assert.equal(r.ga4Key, "e1");
  assert.equal(r.deltaSec, -30 * 60); assert.equal(r.adsCampaignType, "Search");
});

test("level 2: gclid / gbraid / wbraid / utm_source", () => {
  const [g, b, w, u] = run([
    lead("g", T, { gclid: "x" }), lead("b", T, { gbraid: "x" }), lead("w", T, { wbraid: "x", utm_source: "google", utm_medium: "cpc" }),
    lead("u", T, { utm_source: "bing", utm_campaign: "brand" }),
  ], []);
  assert.deepEqual([g, b, w, u].map((r) => [r.level, r.method]), [[2, "gclid"], [2, "gbraid"], [2, "wbraid"], [2, "utm"]]);
  assert.equal(g.sourceMedium, "google / cpc");
  assert.equal(u.sourceMedium, "bing / (none)"); assert.equal(u.campaign, "brand");
  assert.equal(g.ga4Key, null);
});

test("level 1: exactly one free event within ±3 min; outside the window → 0", () => {
  const [r] = run([lead("a", T)], [ev("e1", "202612111002"), ev("far", "202612111004")]);
  assert.equal(r.level, 1); assert.equal(r.method, "time"); assert.equal(r.ga4Key, "e1"); assert.equal(r.deltaSec, 120);
  const [none] = run([lead("a", T)], [ev("far", "202612111004"), ev("early", "202612110956")]);
  assert.equal(none.level, 0); assert.equal(none.method, "none");
  // the window edges: minute 09:57 covers 09:57:00–09:57:59 → overlaps T − 3 min; 10:03 starts at T + 3 min
  assert.ok(inWindow(new Date("2026-12-11T07:57:00Z"), new Date(T)));
  assert.ok(inWindow(new Date("2026-12-11T08:03:00Z"), new Date(T)));
  assert.ok(!inWindow(new Date("2026-12-11T07:56:00Z"), new Date(T)));
  assert.ok(!inWindow(new Date("2026-12-11T08:04:00Z"), new Date(T)));
});

test("several candidates in the window → unknown (also one GA4 row with count 2)", () => {
  const [r] = run([lead("a", T)], [ev("e1", "202612111001"), ev("e2", "202612110959")]);
  assert.equal(r.level, 0); assert.equal(r.method, "ambiguous"); assert.equal(r.ga4Key, null);
  const [c] = run([lead("a", T)], [ev("e1", "202612111001", { count: 2 })]);
  assert.equal(c.level, 0);
});

test("a candidate taken by another lead is not offered", () => {
  // e1 is held by lead «b» (stored level 1) → «a» has only e2
  const [r] = run([lead("a", T)], [ev("e1", "202612111001"), ev("e2", "202612110959")], [row("b", 1, "e1")]);
  assert.equal(r.level, 1); assert.equal(r.ga4Key, "e2");
  // the only event is taken → unknown
  const [n] = run([lead("a", T)], [ev("e1", "202612111001")], [row("b", 1, "e1")]);
  assert.equal(n.level, 0);
  // an event with another lead's site_lead_id is that lead's request
  const [s] = run([lead("a", T)], [ev("e1", "202612111001", { siteLeadId: "S9" }), ev("e2", "202612110959")], [], [["S9", "b"]]);
  assert.equal(s.ga4Key, "e2");
  // a lead with its own site_lead_id never takes an event naming a different request
  const [d] = run([lead("a", T, { site_lead_id: "S1" })], [ev("e1", "202612111001", { siteLeadId: "S2" })]);
  assert.equal(d.level, 0);
  // two leads of the same run on the single event → neither
  const both = run([lead("a", T), lead("b", "2026-12-11T08:01:00Z")], [ev("e1", "202612111001")]);
  assert.deepEqual(both.map((x) => [x.level, x.method]), [[0, "ambiguous"], [0, "ambiguous"]]);
});

test("no downgrade: a lower fresh result keeps the stored level", () => {
  // stored level 1 on e1; a second event shows up in the window → fresh = ambiguous 0 → stays 1 on e1
  const [r] = run([lead("a", T)], [ev("e1", "202612111001"), ev("e2", "202612110959")], [row("a", 1, "e1")]);
  assert.equal(r.level, 1); assert.equal(r.ga4Key, "e1");
  assert.equal(r.matchedAt.toISOString(), "2026-12-09T00:00:00.000Z"); assert.equal(r.checkedAt, NOW);
  // stored level 2, fresh time estimate would be 1 → stays 2
  const [two] = run([lead("a", T)], [ev("e1", "202612111001")], [row("a", 2, null, "gclid")]);
  assert.equal(two.level, 2); assert.equal(two.method, "gclid");
  // upgrade is fine: level 1 → 3 once the event with the lead's site_lead_id arrives
  const [up] = run([lead("a", T, { site_lead_id: "S1" })], [ev("e9", "202612111001", { siteLeadId: "S1" })], [row("a", 1, "e1")]);
  assert.equal(up.level, 3); assert.equal(up.matchedAt, NOW);
  // the same match again → matchedAt is kept
  const [same] = run([lead("a", T)], [ev("e1", "202612111001")], [row("a", 1, "e1")]);
  assert.equal(same.matchedAt.toISOString(), "2026-12-09T00:00:00.000Z");
});

test("recheck: no row → always; levels 0–2 while younger than 5 days; level 3 never", () => {
  const m = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  assert.ok(needsCheck(undefined, m(400), NOW));
  assert.ok(needsCheck({ level: 0 }, m(4.9), NOW));
  assert.ok(needsCheck({ level: 1 }, m(4.9), NOW));
  assert.ok(needsCheck({ level: 2 }, m(1), NOW));
  assert.ok(!needsCheck({ level: 0 }, m(5.1), NOW));
  assert.ok(!needsCheck({ level: 1 }, m(6), NOW));
  assert.ok(!needsCheck({ level: 3 }, m(0), NOW));
  // a level-0 lead picked up within 5 days once its GA4 event is synced
  const [later] = run([lead("a", T)], [ev("e1", "202612111000")], [row("a", 0, null, "none")]);
  assert.equal(later.level, 1); assert.equal(later.matchedAt, NOW);
});

test("lead moment: lead_date + lead_time (Kyiv) over createdAt; invalid → createdAt", () => {
  assert.equal(leadMoment(lead("a", "2026-12-11T09:30:00Z", { lead_date: "2026-12-11", lead_time: "10:00" })).toISOString(), new Date(T).toISOString());
  assert.equal(leadMoment(lead("a", T, { lead_date: "2026-13-11", lead_time: "10:00" })).toISOString(), new Date(T).toISOString());
  assert.equal(leadMoment(lead("a", T, { lead_date: "2026-12-11" })).toISOString(), new Date(T).toISOString());
});

test("DST: summer UTC+3, winter UTC+2, both change days, GA4 on another zone", () => {
  // summer: 15.07 14:02 Kyiv (lead_date/time) ↔ GA4 14:01 Kyiv
  const [s] = run([lead("a", "2026-07-15T00:00:00Z", { lead_date: "2026-07-15", lead_time: "14:02" })], [ev("e", "202607151401")]);
  assert.equal(s.level, 1); assert.equal(s.deltaSec, -60);
  // a +2 (winter) reading of the summer GA4 minute would be an hour off → no match against the UTC createdAt
  const [s2] = run([lead("a", "2026-07-15T11:02:00Z")], [ev("e", "202607151401")]);
  assert.equal(s2.level, 1); assert.equal(s2.deltaSec, -60);
  // spring change 29.03.2026 (03:00 → 04:00): 04:05 EEST = 01:05Z ↔ GA4 04:04
  const [sp] = run([lead("a", "2026-03-29T01:05:00Z")], [ev("e", "202603290404")]);
  assert.equal(sp.level, 1); assert.equal(sp.deltaSec, -60);
  // spring: 02:59 EET = 00:59Z ↔ GA4 02:58 (still winter)
  const [sp2] = run([lead("a", "2026-03-29T00:59:00Z")], [ev("e", "202603290258")]);
  assert.equal(sp2.level, 1);
  // autumn change 25.10.2026 (04:00 → 03:00): the first 03:31 (EEST) = 00:31Z ↔ GA4 03:30 → the first (summer) reading
  const [au] = run([lead("a", "2026-10-25T00:31:00Z")], [ev("e", "202610250330")]);
  assert.equal(au.level, 1); assert.equal(au.deltaSec, -60);
  // autumn, after the change: 04:10 EET = 02:10Z ↔ GA4 04:09
  const [au2] = run([lead("a", "2026-10-25T02:10:00Z")], [ev("e", "202610250409")]);
  assert.equal(au2.level, 1);
  // winter: 10:00 EET = 08:00Z ↔ GA4 10:01 — and NOT 09:01 (that would be +3)
  assert.equal(run([lead("a", T)], [ev("e", "202612111001")])[0].level, 1);
  assert.equal(run([lead("a", T)], [ev("e", "202612110901")])[0].level, 0);
  // the property on New York time (GA4_TIME_ZONE): 03:00 EST = 08:00Z
  assert.equal(run([lead("a", T)], [ev("e", "202612110301")], [], [], "America/New_York")[0].level, 1);
  assert.equal(run([lead("a", T)], [ev("e", "202612110301")])[0].level, 0);
});
