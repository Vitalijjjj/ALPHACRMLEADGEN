import { test } from "node:test";
import assert from "node:assert/strict";
import { parseZoned, zonedToUtc } from "@/lib/tz";

const K = "Europe/Kyiv";
test("Kyiv winter = UTC+2, summer = UTC+3", () => {
  assert.equal(zonedToUtc(2026, 12, 10, 14, 35, K).toISOString(), "2026-12-10T12:35:00.000Z");
  assert.equal(zonedToUtc(2026, 7, 1, 9, 0, K).toISOString(), "2026-07-01T06:00:00.000Z");
});
test("autumn change 25.10.2026: the repeated 03:xx hour → the first (summer) one", () => {
  assert.equal(zonedToUtc(2026, 10, 25, 3, 30, K).toISOString(), "2026-10-25T00:30:00.000Z");
  assert.equal(zonedToUtc(2026, 10, 25, 4, 30, K).toISOString(), "2026-10-25T02:30:00.000Z");
  assert.equal(zonedToUtc(2026, 10, 25, 2, 30, K).toISOString(), "2026-10-24T23:30:00.000Z");
});
test("spring change 29.03.2026: the missing 03:xx hour → shifted forward", () => {
  assert.equal(zonedToUtc(2026, 3, 29, 2, 59, K).toISOString(), "2026-03-29T00:59:00.000Z");
  assert.equal(zonedToUtc(2026, 3, 29, 3, 30, K).toISOString(), "2026-03-29T01:30:00.000Z");
  assert.equal(zonedToUtc(2026, 3, 29, 4, 0, K).toISOString(), "2026-03-29T01:00:00.000Z");
});
test("other zones (property may be on another zone)", () => {
  assert.equal(zonedToUtc(2026, 12, 10, 14, 35, "America/Los_Angeles").toISOString(), "2026-12-10T22:35:00.000Z");
  assert.equal(zonedToUtc(2026, 12, 10, 14, 35, "UTC").toISOString(), "2026-12-10T14:35:00.000Z");
});
test("parseZoned validates", () => {
  assert.equal(parseZoned("2026-12-10", "09:05", K)?.toISOString(), "2026-12-10T07:05:00.000Z");
  assert.equal(parseZoned("2026-12-10", "9:05:59", K)?.toISOString(), "2026-12-10T07:05:00.000Z");
  for (const [d, t] of [["10.12.2026", "09:05"], ["2026-02-31", "10:00"], ["2026-12-10", "24:00"], ["2026-12-10", ""], ["", "10:00"]]) assert.equal(parseZoned(d, t, K), null, `${d} ${t}`);
});
