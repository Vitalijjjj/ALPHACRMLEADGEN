import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { DROP_ORDER, LEAD_DIMS, LEAD_FIELDS, cleanValue, daysToReplace, dayList, fetchWithFallback, fieldNamedInError, nextDrop, parseDhm, toLeadRows, type LeadField } from "@/lib/ga4Leads";

const fx = JSON.parse(readFileSync("tests/fixtures/ga4-lead-events.json", "utf8")) as { rows: { dims: string[]; mets: number[] }[] };
const K = "Europe/Kyiv";
class Ga4Err extends Error { constructor(m: string, public status: number) { super(m); } }

test("all 9 dimensions, dateHourMinute never in the drop order, lead_id last", () => {
  assert.equal(LEAD_FIELDS.length, 9); // the Data API maximum
  assert.ok(!DROP_ORDER.includes("dhm"));
  assert.equal(DROP_ORDER.at(-1), "siteLeadId");
  assert.deepEqual(DROP_ORDER.slice(0, 6), ["adsCampaignType", "city", "pagePath", "device", "campaign", "landingPage"]);
});

test("(not set) and friends → empty", () => {
  assert.equal(cleanValue("(not set)"), "");
  assert.equal(cleanValue("(data not available)"), "");
  assert.equal(cleanValue(" Search "), "Search");
  assert.equal(cleanValue(undefined), "");
});

test("dateHourMinute → day + UTC", () => {
  assert.deepEqual(parseDhm("202612101435", K), { day: "2026-12-10", at: new Date("2026-12-10T12:35:00Z") });
  assert.equal(parseDhm("202610250330", K)?.at.toISOString(), "2026-10-25T00:30:00.000Z");
  assert.equal(parseDhm("2026121014", K), null);
});

test("fixture rows → table rows: empty values, sums of identical rows, bad minutes skipped", () => {
  const { rows, bad } = toLeadRows(fx.rows, [...LEAD_FIELDS], K);
  assert.equal(bad, 1);
  assert.equal(rows.length, 3);
  const a = rows.find((r) => r.siteLeadId === "sl_1")!;
  assert.equal(a.count, 2);                // two identical GA4 rows summed
  assert.equal(a.adsCampaignType, "Search");
  assert.equal(a.minuteAt.toISOString(), "2026-12-10T12:35:00.000Z");
  const b = rows.find((r) => r.siteLeadId === "")!;
  assert.equal(b.campaign, "");            // (not set)
  assert.equal(b.city, "");
  assert.deepEqual(a.dims, LEAD_FIELDS);
  // the key is stable → re-sync is idempotent
  assert.deepEqual(toLeadRows(fx.rows, [...LEAD_FIELDS], K).rows.map((r) => r.key), rows.map((r) => r.key));
});

test("rows of a run without some fields keep them empty", () => {
  const fields = LEAD_FIELDS.filter((f) => f !== "adsCampaignType" && f !== "city");
  const raw = [{ dims: fields.map((f) => (f === "dhm" ? "202612101435" : `${f}-v`)), mets: [1] }];
  const [r] = toLeadRows(raw, fields, K).rows;
  assert.equal(r.adsCampaignType, ""); assert.equal(r.city, ""); assert.equal(r.campaign, "campaign-v");
  assert.deepEqual(r.dims, fields);
});

test("error message → the field it names (not a longer name containing it)", () => {
  const all = [...LEAD_FIELDS];
  assert.equal(fieldNamedInError("Field customEvent:lead_id is not a valid dimension.", all), "siteLeadId");
  assert.equal(fieldNamedInError("Please remove sessionGoogleAdsCampaignType to make the request compatible.", all), "adsCampaignType");
  assert.equal(fieldNamedInError("landingPagePlusQueryString is incompatible", all), null);
  assert.equal(fieldNamedInError("Invalid dateHourMinute", all), null); // never dropped by name
  assert.equal(nextDrop("something else", all), "adsCampaignType");
  assert.equal(nextDrop("something else", ["dhm", "siteLeadId"]), "siteLeadId");
  assert.equal(nextDrop("something else", ["dhm"]), null);
});

test("fallback: metadata says lead_id is not registered → asked without it, reason recorded", async () => {
  const asked: string[][] = [];
  const available = new Set(Object.values(LEAD_DIMS).filter((d) => d !== "customEvent:lead_id"));
  const out = await fetchWithFallback(async (d) => { asked.push(d); return []; }, available);
  assert.equal(asked.length, 1);
  assert.ok(!asked[0].includes("customEvent:lead_id"));
  assert.ok(out.dropped.siteLeadId?.includes("не зареєстровано"));
});

test("fallback: 400s drop the named field first, then by order; other errors are thrown", async () => {
  const asked: string[][] = [];
  const out = await fetchWithFallback(async (d) => {
    asked.push(d);
    if (d.includes("customEvent:lead_id")) throw new Ga4Err("Field customEvent:lead_id is not a valid dimension", 400);
    if (d.includes("sessionGoogleAdsCampaignType")) throw new Ga4Err("Dimensions are incompatible", 400);
    return [{ dims: d.map(() => "x"), mets: [1] }];
  }, null);
  assert.equal(asked.length, 3);
  assert.deepEqual(Object.keys(out.dropped).sort(), ["adsCampaignType", "siteLeadId"].sort());
  assert.ok(out.fields.includes("dhm"));
  await assert.rejects(fetchWithFallback(async () => { throw new Ga4Err("quota", 429); }, null), /quota/);
  await assert.rejects(fetchWithFallback(async () => { throw new Ga4Err("bad", 400); }, new Set(["dateHourMinute"])), /bad/);
  await assert.rejects(fetchWithFallback(async () => [], new Set(["city"])), /dateHourMinute/);
});

test("data-loss guard: a day whose stored rows have a dropped field filled is kept", () => {
  const days = dayList("2026-12-08", "2026-12-10");
  assert.deepEqual(days, ["2026-12-08", "2026-12-09", "2026-12-10"]);
  const filled = new Map<string, Set<string>>([["2026-12-08", new Set(["siteLeadId"])], ["2026-12-09", new Set()]]);
  assert.deepEqual(daysToReplace(days, ["siteLeadId" as LeadField], filled), { replace: ["2026-12-09", "2026-12-10"], skip: ["2026-12-08"] });
  assert.deepEqual(daysToReplace(days, ["city" as LeadField], filled), { replace: days, skip: [] });
  assert.deepEqual(daysToReplace(days, [], filled), { replace: days, skip: [] }); // full run replaces everything
});
