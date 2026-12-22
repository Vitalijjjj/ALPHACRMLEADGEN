import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_THRESHOLDS, evaluateAlerts, hasContact, isNegated, needsAttention, normalizeAlertSettings, sendDecision, telegramText,
  type AlertData, type AlertItem, type AlertSettings, type RuleId,
} from "@/lib/adAlerts";

// «Що горить»: every rule on plain rows. «Now» = 13.12.2026 08:30 Kyiv → yesterday 12.12, last 3 days 10–12.12, last 7 days 06–12.12.
const NOW = new Date("2026-12-13T06:30:00Z");
const base = (): AlertData => ({
  now: NOW,
  google: { daily: [], terms: [], termRate: 1, negatives: [], changes: [], pages: [], ads: [], leads: [] },
  fb: { daily: [], leads: [], orphans: [] },
  unprocessed: [], fresh: [],
  campaignHref: { google: "/ads/контекст", fb: "/ads/таргет" },
  leadHref: (n) => `/leads/${n}`,
});
const settings = (over: Partial<AlertSettings["thresholds"]> = {}, off: RuleId[] = []): AlertSettings => ({ thresholds: { ...DEFAULT_THRESHOLDS, ...over }, off });
const run = (d: AlertData, s = settings()) => evaluateAlerts(d, s);
const only = (items: AlertItem[], rule: RuleId) => items.filter((i) => i.rule === rule);
const gd = (date: string, o: Partial<AlertData["google"] & object> & Record<string, unknown> = {}) => ({
  date, campaignId: "c1", campaign: "Лендинги", adgroup: "ag", keywordId: "k1", keyword: "сайт під ключ", matchType: "PHRASE", spendUah: 0, conversions: 0, ...o,
});
const fd = (date: string, o: Record<string, unknown> = {}) => ({ date, campaignId: "f1", campaign: "Експати", spendUsd: 0, fbLeads: 0, ...o });
const hrs = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

// ── thresholds ──

test("settings: defaults, bad values fall back, topN clamped, unknown rules dropped, tools upper-cased", () => {
  assert.deepEqual(normalizeAlertSettings(undefined).thresholds, DEFAULT_THRESHOLDS);
  const s = normalizeAlertSettings({ thresholds: { gCampSpend3d: "2000", gDaySpend: -5, fbCostPerTargetUsd: "abc", topN: 99, manualTools: ["google_ads_editor", " "] }, off: ["g_key", "nope"] });
  assert.equal(s.thresholds.gCampSpend3d, 2000);
  assert.equal(s.thresholds.gDaySpend, 500);
  assert.equal(s.thresholds.fbCostPerTargetUsd, 12);
  assert.equal(s.thresholds.topN, 20);
  assert.deepEqual(s.thresholds.manualTools, ["GOOGLE_ADS_EDITOR"]);
  assert.deepEqual(s.off, ["g_key"]);
});

test("defaults are the agreed ones", () => {
  const t = DEFAULT_THRESHOLDS;
  assert.deepEqual([t.gCampSpend3d, t.gDaySpend, t.gKeySpend7d, t.gTermSpend30d, t.fbCampSpend3dUsd, t.fbCostPerTargetUsd, t.fbGapHours, t.unprocHours, t.staleDays], [1500, 500, 800, 300, 20, 12, 2, 24, 2]);
});

// ── 1 · Google campaign without targeted leads ──

test("rule 1: ≥ 1500 ₴ in 3 days and no leads → red; boundary 1500 fires, 1499 does not", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-10", { spendUah: 700 }), gd("2026-12-11", { spendUah: 400 }), gd("2026-12-12", { spendUah: 400 })];
  const i = only(run(d), "g_camp");
  assert.equal(i.length, 1);
  assert.equal(i[0].tone, "red");
  assert.match(i[0].lines[0].text, /Лендинги.*1 500 ₴.*цільових 0.*лідів немає/);
  d.google!.daily[2] = gd("2026-12-12", { spendUah: 399 });
  assert.equal(only(run(d), "g_camp").length, 0);
});

test("rule 1: spend outside the 3 days does not count; a targeted lead of that campaign silences it", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-09", { spendUah: 5000 }), gd("2026-12-12", { spendUah: 1000 })];
  assert.equal(only(run(d), "g_camp").length, 0);
  d.google!.daily = [gd("2026-12-12", { spendUah: 2000 })];
  assert.equal(only(run(d), "g_camp").length, 1);
  d.google!.leads = [{ number: 5, campaign: "лендинги", targeted: true, active: true }];
  assert.equal(only(run(d), "g_camp").length, 0);
});

test("rule 1: leads still in work → amber with a note; unattributed leads → amber + hint", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12", { spendUah: 2000 })];
  d.google!.leads = [{ number: 7, campaign: "лендинги", targeted: false, active: true }];
  const i = only(run(d), "g_camp")[0];
  assert.equal(i.tone, "amber");
  assert.match(i.lines[0].text, /лідів 1, ще в роботі 1/);
  d.google!.leads = [{ number: 8, campaign: null, targeted: false, active: true }];
  const j = only(run(d), "g_camp")[0];
  assert.equal(j.tone, "amber");
  assert.match(j.lines.at(-1)!.text, /без прив'язки до кампанії/);
});

test("rule 1: threshold from the settings; rule can be switched off", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12", { spendUah: 900 })];
  assert.equal(only(run(d), "g_camp").length, 0);
  assert.equal(only(run(d, settings({ gCampSpend3d: 800 })), "g_camp").length, 1);
  assert.equal(only(run(d, settings({ gCampSpend3d: 800 }, ["g_camp"])), "g_camp").length, 0);
});

// ── 2 · tracking down ──

test("rule 2: yesterday > 500 ₴ and 0 conversions → red; exactly 500, any conversion, no row for yesterday → silent", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12", { spendUah: 500.01 })];
  assert.equal(only(run(d), "g_track")[0].tone, "red");
  assert.match(only(run(d), "g_track")[0].title, /учора 500 ₴ і жодної конверсії/);
  d.google!.daily = [gd("2026-12-12", { spendUah: 500 })];
  assert.equal(only(run(d), "g_track").length, 0);
  d.google!.daily = [gd("2026-12-12", { spendUah: 900, conversions: 0.5 })];
  assert.equal(only(run(d), "g_track").length, 0);
  d.google!.daily = [gd("2026-12-11", { spendUah: 900 })];
  assert.equal(only(run(d), "g_track").length, 0);
});

// ── 3 · keywords ──

test("rule 3: keyword ≥ 800 ₴ in 7 days with 0 conversions → top 5 by spend; converted / cheap / old / keyword-less rows skipped", () => {
  const d = base();
  const rows: ReturnType<typeof gd>[] = [];
  for (let k = 1; k <= 7; k++) rows.push(gd("2026-12-11", { keywordId: `k${k}`, keyword: `ключ ${k}`, spendUah: 800 + k * 10 }));
  rows.push(gd("2026-12-11", { keywordId: "kc", keyword: "конвертує", spendUah: 5000, conversions: 1 }));
  rows.push(gd("2026-12-11", { keywordId: "kd", keyword: "дешевий", spendUah: 799 }));
  rows.push(gd("2026-12-01", { keywordId: "ko", keyword: "старий", spendUah: 9000 }));
  rows.push(gd("2026-12-11", { keywordId: "", keyword: "", spendUah: 9000 }));
  d.google!.daily = rows;
  const i = only(run(d), "g_key")[0];
  assert.equal(i.tone, "amber");
  assert.equal(i.lines.length, 5);
  assert.match(i.lines[0].text, /ключ 7/);
  assert.match(i.title, /7 ключів.*топ-5/);
  assert.ok(!i.lines.some((l) => /конвертує|дешевий|старий/.test(l.text)));
});

test("rule 3: spend of one keyword is summed over days", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-08", { spendUah: 400 }), gd("2026-12-12", { spendUah: 400 })];
  assert.equal(only(run(d), "g_key").length, 1);
});

// ── 4 · search terms ──

test("rule 4: term ≥ 300 ₴, 0 conversions, not in negatives → 🧹 top 5", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12")];
  d.google!.terms = [
    { campaign: "Лендинги", searchTerm: "безкоштовний сайт", status: "NONE", clicks: 12, spend: 410, conversions: 0 },
    { campaign: "Лендинги", searchTerm: "дешево", status: "NONE", clicks: 3, spend: 299, conversions: 0 },
    { campaign: "Лендинги", searchTerm: "купити сайт", status: "NONE", clicks: 9, spend: 900, conversions: 2 },
  ];
  const i = only(run(d), "g_term")[0];
  assert.equal(i.tone, "clean");
  assert.equal(i.lines.length, 1);
  assert.match(i.lines[0].text, /безкоштовний сайт.*410 ₴, 12 кліків/);
});

test("rule 4: already excluded (status or a negative keyword of any type) is not shown; another campaign's negative does not cover", () => {
  const camps = new Set(["лендинги", "інша"]);
  assert.equal(isNegated("безкоштовний сайт", "EXCLUDED", "Лендинги", [], camps), true);
  assert.equal(isNegated("безкоштовний сайт", "ADDED_EXCLUDED", "Лендинги", [], camps), true);
  assert.equal(isNegated("безкоштовний сайт", "NONE", "Лендинги", [{ keyword: "безкоштовний", matchType: "BROAD", where: "" }], camps), true);
  assert.equal(isNegated("сайт безкоштовний", "NONE", "Лендинги", [{ keyword: "безкоштовний сайт", matchType: "BROAD", where: "" }], camps), true);
  assert.equal(isNegated("сайт безкоштовний", "NONE", "Лендинги", [{ keyword: "безкоштовний сайт", matchType: "PHRASE", where: "" }], camps), false);
  assert.equal(isNegated("весь безкоштовний сайт тут", "NONE", "Лендинги", [{ keyword: "безкоштовний сайт", matchType: "PHRASE", where: "" }], camps), true);
  assert.equal(isNegated("безкоштовний сайт", "NONE", "Лендинги", [{ keyword: "безкоштовний сайт", matchType: "EXACT", where: "" }], camps), true);
  assert.equal(isNegated("безкоштовний сайт 2", "NONE", "Лендинги", [{ keyword: "безкоштовний сайт", matchType: "EXACT", where: "" }], camps), false);
  assert.equal(isNegated("безкоштовний сайт", "NONE", "Лендинги", [{ keyword: "безкоштовний", matchType: "BROAD", where: "Інша" }], camps), false);
  assert.equal(isNegated("безкоштовний сайт", "NONE", "Лендинги", [{ keyword: "безкоштовний", matchType: "BROAD", where: "Список мінусів" }], camps), true);
});

test("rule 4: the term sheet has no currency — the account's rate converts it to ₴", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12")];
  d.google!.termRate = 40;
  d.google!.terms = [{ campaign: "Лендинги", searchTerm: "x", status: "NONE", clicks: 4, spend: 8, conversions: 0 }]; // 8 × 40 = 320 ₴
  assert.equal(only(run(d), "g_term").length, 1);
  d.google!.termRate = 30; // 240 ₴
  assert.equal(only(run(d), "g_term").length, 0);
});

// ── 5 · pages and ads ──

test("rule 5: a page that is not 200 → red, with the code / redirect; 200 is silent; no query string leaks", () => {
  const d = base();
  d.google!.pages = [
    { url: "https://www.alphadigitalua.com/landing/?gclid=SECRET", code: "200", redirectTo: "" },
    { url: "https://www.alphadigitalua.com/old?utm=1", code: "301", redirectTo: "https://www.alphadigitalua.com/new" },
    { url: "https://www.alphadigitalua.com/broken", code: "404", redirectTo: "" },
    { url: "https://www.alphadigitalua.com/down", code: "", redirectTo: "" },
  ];
  const i = only(run(d), "g_page")[0];
  assert.equal(i.tone, "red");
  assert.equal(i.lines.length, 3);
  assert.ok(i.lines.some((l) => /old — 301 → .*\/new/.test(l.text)));
  assert.ok(i.lines.some((l) => /down — немає відповіді/.test(l.text)));
  assert.ok(!JSON.stringify(i).includes("SECRET"));
});

test("rule 5: an ENABLED ad that is disapproved → red; paused / approved ones are silent", () => {
  const d = base();
  d.google!.ads = [
    { campaign: "Лендинги", adgroup: "A", adId: "1", status: "ENABLED", approval: "APPROVED" },
    { campaign: "Лендинги", adgroup: "A", adId: "2", status: "ENABLED", approval: "DISAPPROVED" },
    { campaign: "Лендинги", adgroup: "B", adId: "3", status: "PAUSED", approval: "DISAPPROVED" },
    { campaign: "Лендинги", adgroup: "B", adId: "4", status: "ENABLED", approval: "APPROVED_LIMITED" },
  ];
  const i = only(run(d), "g_ad")[0];
  assert.equal(i.tone, "red");
  assert.equal(i.lines.length, 1);
  assert.match(i.lines[0].text, /· 2$/);
});

// ── 6 · changes ──

const ch = (at: string, tool: string, o: Record<string, string> = {}) => ({ at: new Date(at), tool, object: "CAMPAIGN_BUDGET", operation: "UPDATE", campaign: "Лендинги", ...o });

test("rule 6: not-manual changes yesterday → 🟠 by tool; the info line counts all changes and tools", () => {
  const d = base();
  d.google!.changes = [
    ch("2026-12-12T10:00:00Z", "GOOGLE_ADS_WEB_CLIENT"), ch("2026-12-12T11:00:00Z", "GOOGLE_ADS_WEB_CLIENT"),
    ch("2026-12-12T12:00:00Z", "GOOGLE_ADS_RECOMMENDATIONS", { object: "AD_GROUP_CRITERION", operation: "CREATE" }),
  ];
  const items = only(run(d), "g_change");
  const auto = items.find((i) => i.tone === "amber")!;
  assert.match(auto.title, /1 зміна в кабінеті не вручну/);
  assert.match(auto.lines[0].text, /рекомендації Google — 1: create ad_group_criterion ×1/);
  const info = items.find((i) => i.tone === "info")!;
  assert.match(info.title, /змін у кабінеті учора — 3 \(кабінет \(вручну\) 2, рекомендації Google 1\)/);
});

test("rule 6: only manual changes → just the info line, which alone never sends; other days are ignored", () => {
  const d = base();
  d.google!.changes = [ch("2026-12-12T10:00:00Z", "GOOGLE_ADS_WEB_CLIENT"), ch("2026-12-11T10:00:00Z", "GOOGLE_ADS_RECOMMENDATIONS"), ch("2026-12-13T05:00:00Z", "GOOGLE_ADS_RECOMMENDATIONS")];
  const items = only(run(d), "g_change");
  assert.deepEqual(items.map((i) => i.tone), ["info"]);
  assert.equal(needsAttention(items), false);
  d.google!.changes = [];
  assert.equal(only(run(d), "g_change").length, 0);
});

test("rule 6: «manual» tools come from the settings", () => {
  const d = base();
  d.google!.changes = [ch("2026-12-12T10:00:00Z", "GOOGLE_ADS_RECOMMENDATIONS")];
  assert.equal(only(run(d), "g_change").some((i) => i.tone === "amber"), true);
  assert.equal(only(run(d, settings({ manualTools: ["GOOGLE_ADS_RECOMMENDATIONS"] })), "g_change").some((i) => i.tone === "amber"), false);
});

test("rule 6: the Kyiv day decides, not the UTC one (23:30 UTC = 01:30 next day Kyiv)", () => {
  const d = base();
  d.google!.changes = [ch("2026-12-11T23:30:00Z", "GOOGLE_ADS_RECOMMENDATIONS")]; // 12.12 01:30 Kyiv
  assert.equal(only(run(d), "g_change").some((i) => i.tone === "amber"), true);
});

// ── 7 · Meta ──

test("rule 7a: ≥ $20 in 3 days and no leads (neither FB nor CRM) → red", () => {
  const d = base();
  d.fb!.daily = [fd("2026-12-10", { spendUsd: 8 }), fd("2026-12-11", { spendUsd: 7 }), fd("2026-12-12", { spendUsd: 5 })];
  const i = only(run(d), "fb_camp")[0];
  assert.equal(i.tone, "red");
  assert.match(i.lines[0].text, /Експати.*\$20 за 3 дні, 0 лідів/);
  d.fb!.daily[2] = fd("2026-12-12", { spendUsd: 4.99 });
  assert.equal(only(run(d), "fb_camp").length, 0);
});

test("rule 7a: a FB lead in the sheet or a CRM lead of the campaign silences it; old days do not count", () => {
  const d = base();
  d.fb!.daily = [fd("2026-12-12", { spendUsd: 30, fbLeads: 1 })];
  assert.equal(only(run(d), "fb_camp").length, 0);
  d.fb!.daily = [fd("2026-12-12", { spendUsd: 30 })];
  d.fb!.leads = [{ number: 1, day: "2026-12-11", campaignId: "f1", targeted: false, active: true }];
  assert.equal(only(run(d), "fb_camp").length, 0);
  d.fb!.leads = [{ number: 1, day: "2026-12-08", campaignId: "f1", targeted: false, active: true }]; // before the 3-day window
  assert.equal(only(run(d), "fb_camp").length, 1);
  d.fb!.daily = [fd("2026-12-08", { spendUsd: 90 })];
  d.fb!.leads = [];
  assert.equal(only(run(d), "fb_camp").length, 0);
});

test("rule 7b: cost per targeted lead over 7 days above $12 → 🟠; at or below the threshold is silent", () => {
  const d = base();
  d.fb!.daily = [fd("2026-12-08", { spendUsd: 40, fbLeads: 4 }), fd("2026-12-12", { spendUsd: 30, fbLeads: 3 })];
  d.fb!.leads = [{ number: 1, day: "2026-12-09", campaignId: "f1", targeted: true, active: true }, { number: 2, day: "2026-12-10", campaignId: "f1", targeted: true, active: true }, { number: 3, day: "2026-12-10", campaignId: "f1", targeted: false, active: true }];
  const i = only(run(d), "fb_cpl")[0]; // $70 / 2 = $35
  assert.equal(i.tone, "amber");
  assert.match(i.lines[0].text, /\$70, цільових 2 → \$35 за цільовий/);
  assert.equal(only(run(d, settings({ fbCostPerTargetUsd: 35 })), "fb_cpl").length, 0);
  assert.equal(only(run(d, settings({ fbCostPerTargetUsd: 34.9 })), "fb_cpl").length, 1);
});

test("rule 7b: no targeted leads at all counts too, but a campaign already in 7a is not repeated", () => {
  const d = base();
  d.fb!.daily = [fd("2026-12-07", { spendUsd: 15 })]; // old spend: not in the 3-day window → only 7b
  const i = only(run(d), "fb_cpl")[0];
  assert.match(i.lines[0].text, /цільових 0$/);
  d.fb!.daily = [fd("2026-12-12", { spendUsd: 25 })]; // 7a fires → 7b stays silent for it
  assert.equal(only(run(d), "fb_camp").length, 1);
  assert.equal(only(run(d), "fb_cpl").length, 0);
});

// ── 8 · FB leads missing in the CRM ──

test("rule 8: a lead of the FB sheet not in the CRM for more than 2 hours → red; younger ones are silent", () => {
  const d = base();
  d.fb!.orphans = [{ at: hrs(1.5) }];
  assert.equal(only(run(d), "fb_gap").length, 0);
  d.fb!.orphans = [{ at: hrs(2) }]; // exactly 2 h is not «понад 2 год»
  assert.equal(only(run(d), "fb_gap").length, 0);
  d.fb!.orphans = [{ at: hrs(1.5) }, { at: hrs(5) }];
  const i = only(run(d), "fb_gap")[0];
  assert.equal(i.tone, "red");
  assert.match(i.title, /понад 2 год: 1$/);
  assert.match(i.lines[0].text, /5 год/);
  assert.equal(only(run(d, settings({ fbGapHours: 6 })), "fb_gap").length, 0);
});

// ── 9 · leads without contact ──

test("rule 9: numbers of the deals, no names / phones; empty list → nothing", () => {
  const d = base();
  assert.equal(only(run(d), "unproc").length, 0);
  d.unprocessed = [{ number: 205, createdAt: hrs(30) }, { number: 101, createdAt: hrs(70) }];
  const i = only(run(d), "unproc")[0];
  assert.equal(i.tone, "amber");
  assert.match(i.title, /понад добу: 2/);
  assert.equal(i.lines[0].text, "Угоди: #101, #205");
  assert.equal(i.lines[1].href, "/leads/101");
});

test("rule 9: many leads are cut to a list with «ще N»", () => {
  const d = base();
  d.unprocessed = Array.from({ length: 20 }, (_, k) => ({ number: k + 1, createdAt: hrs(30 + k) }));
  assert.match(only(run(d), "unproc")[0].lines[0].text, /… ще 5$/);
});

test("contact = any manager activity after creation: call, message, comment, stage change, touch, contact date", () => {
  const created = new Date("2026-12-10T10:00:00Z");
  const lead = (o: Partial<Parameters<typeof hasContact>[0]> = {}) => ({ createdAt: created, lastContact: null, customFields: {}, activities: [], ...o });
  const at = (min: number, type: string) => ({ type, createdAt: new Date(created.getTime() + min * 60_000) });
  assert.equal(hasContact(lead()), false);
  for (const type of ["CALL", "MESSAGE", "NOTE", "STATUS_CHANGE"]) assert.equal(hasContact(lead({ activities: [at(30, type)] })), true, type);
  assert.equal(hasContact(lead({ activities: [at(30, "TASK_CREATED"), at(31, "TASK_DONE"), at(32, "DEAL_CREATED")] })), false);
  assert.equal(hasContact(lead({ activities: [at(0.5, "NOTE"), at(0.9, "STATUS_CHANGE")] })), false); // the system's, within a minute of creation
  assert.equal(hasContact(lead({ lastContact: new Date(created.getTime() + 3_600_000) })), true);
  assert.equal(hasContact(lead({ lastContact: created })), false);
  assert.equal(hasContact(lead({ customFields: { touches: { stage: "QUALIFICATION", at: ["2026-12-10T12:00:00Z"] } } })), true);
  assert.equal(hasContact(lead({ customFields: { touches: { stage: "QUALIFICATION", at: [] } } })), false);
});

// ── 10 · stale data ──

test("rule 10: older than 2 days, never loaded or failed → 📭; fresh data is silent", () => {
  const d = base();
  d.fresh = [{ name: "«FB → CRM»", ageDays: 1 }, { name: "«Google запити»", ageDays: 2 }];
  assert.equal(only(run(d), "stale").length, 0);
  d.fresh = [
    { name: "«FB → CRM»", ageDays: 3 }, { name: "«Google → CRM»", ageDays: null }, { name: "Синк «FB → CRM»", ageDays: 0, error: "Meta token expired" },
    { name: "«Google запити»", ageDays: 1 },
  ];
  const i = only(run(d), "stale")[0];
  assert.equal(i.tone, "stale");
  assert.equal(i.lines.length, 3);
  assert.match(i.lines[0].text, /3 дні тому/);
  assert.match(i.lines[1].text, /ще не завантажувався/);
  assert.match(i.lines[2].text, /помилка — Meta token expired/);
  assert.equal(only(run(d, settings({ staleDays: 5 })), "stale")[0].lines.length, 2); // the 3-day-old one is fine now; the never-loaded and the failed remain
});

// ── ordering, message, sending ──

test("items are sorted by urgency: 🔴 → 🟠 → 🧹 → 📭 → ℹ️", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12", { spendUah: 2000 })];
  d.google!.terms = [{ campaign: "Лендинги", searchTerm: "x", status: "NONE", clicks: 1, spend: 500, conversions: 0 }];
  d.google!.changes = [ch("2026-12-12T10:00:00Z", "GOOGLE_ADS_WEB_CLIENT")];
  d.unprocessed = [{ number: 1, createdAt: hrs(30) }];
  d.fresh = [{ name: "x", ageDays: 9 }];
  const tones = run(d).map((i) => i.tone);
  const order = ["red", "amber", "clean", "stale", "info"];
  assert.deepEqual([...tones].sort((a, b) => order.indexOf(a) - order.indexOf(b)), tones);
  assert.equal(tones[0], "red");
  assert.equal(tones.at(-1), "info");
});

test("telegram text: emoji by tone, deal numbers only, HTML escaped, date in the header", () => {
  const d = base();
  d.google!.daily = [gd("2026-12-12", { spendUah: 2000, campaign: "A <b> & B" })];
  d.unprocessed = [{ number: 101, createdAt: hrs(30) }];
  d.google!.changes = [ch("2026-12-12T10:00:00Z", "GOOGLE_ADS_WEB_CLIENT")];
  const text = telegramText(run(d), "2026-12-13");
  assert.match(text, /^<b>Що горить · 13\.12<\/b>/);
  assert.match(text, /🔴/);
  assert.match(text, /🟠 Ліди без контакту понад добу: 1/);
  assert.match(text, /ℹ️ Google: змін у кабінеті учора — 1/);
  assert.match(text, /Угоди: #101/);
  assert.ok(text.includes("A &lt;b&gt; &amp; B"));
  assert.ok(!/<b> &/.test(text.replace("<b>Що горить · 13.12</b>", "")));
  assert.ok(!/\+?\d{9,}/.test(text), "no phone-like numbers");
});

test("telegram text: stays under the Telegram limit and says how many items were cut", () => {
  const items: AlertItem[] = Array.from({ length: 60 }, (_, k) => ({
    id: `x${k}`, rule: "g_key", n: 3, tone: "amber", title: `Пункт ${k} ${"щось довге ".repeat(8)}`, lines: [{ text: "рядок ".repeat(20) }],
  }));
  const text = telegramText(items, "2026-12-13");
  assert.ok(text.length <= 4096);
  assert.match(text, /… і ще \d+ — у CRM → Реклама$/);
});

test("sending: only the cron; no ALERT_* → never; once a day; only when something needs action", () => {
  const red: AlertItem = { id: "a", rule: "g_track", n: 2, tone: "red", title: "t", lines: [] };
  const info: AlertItem = { id: "b", rule: "g_change", n: 6, tone: "info", title: "i", lines: [] };
  const o = { send: true, configured: true, today: "2026-12-13", items: [red] };
  assert.equal(sendDecision(o), "send");
  assert.equal(sendDecision({ ...o, send: false }), "manual");
  assert.equal(sendDecision({ ...o, configured: false }), "not_configured");
  assert.equal(sendDecision({ ...o, sentDay: "2026-12-13" }), "already");
  assert.equal(sendDecision({ ...o, sentDay: "2026-12-12" }), "send");
  assert.equal(sendDecision({ ...o, items: [] }), "nothing");
  assert.equal(sendDecision({ ...o, items: [info] }), "nothing");
  assert.equal(sendDecision({ ...o, items: [info, red] }), "send");
  // not configured wins even over «already» and «nothing»: nothing is ever sent
  assert.equal(sendDecision({ ...o, configured: false, items: [], sentDay: "2026-12-13" }), "not_configured");
});

test("no data at all (tables empty, nothing synced) → no items except the stale-data rule", () => {
  const d = base();
  d.google = null; d.fb = null;
  assert.deepEqual(run(d), []);
  d.fresh = [{ name: "Google-таблиця з рекламою", ageDays: null, error: "ADS_SHEET_ID не підключено" }];
  assert.deepEqual(run(d).map((i) => i.rule), ["stale"]);
});

test("fb_hook: a Meta lead the sheet created and the webhook never completed → red after N hours, numbers only, off works", () => {
  const d = base();
  assert.equal(only(run(d), "fb_hook").length, 0); // no field at all (old data) → nothing
  d.fb!.sheetOnly = [{ number: 879, createdAt: hrs(1) }];
  assert.equal(only(run(d), "fb_hook").length, 0); // younger than fbGapHours (2)
  d.fb!.sheetOnly = [{ number: 887, createdAt: hrs(9) }, { number: 879, createdAt: hrs(50) }, { number: 880, createdAt: hrs(1) }];
  const i = only(run(d), "fb_hook")[0];
  assert.equal(i.tone, "red");
  assert.match(i.title, /: 2$/);
  assert.match(i.lines[0].text, /^Угоди: #879, #887$/);
  assert.match(i.lines[1].text, /2 дн/);
  assert.equal(i.lines[2].href, "/leads/879");
  assert.ok(!/\+?380\d/.test(telegramText([i], "2026-12-13")), "no phones in Telegram");
  assert.equal(only(run(d, settings({}, ["fb_hook"])), "fb_hook").length, 0);
});
