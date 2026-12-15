import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { changeTime, isAuditSheet, parseAudit, parseChanges, parseGoogleDaily, parseSearchTerms, readHeader } from "@/lib/gadsFeed";

const fx = JSON.parse(readFileSync("tests/fixtures/google-sheets.json", "utf8")) as Record<"daily" | "terms" | "changes" | "audit", unknown[][]>;

test("«оновлено …» header stamp → Kyiv time, column dropped", () => {
  const h = readHeader(fx.terms);
  assert.equal(h.snapshotAt?.toISOString(), "2026-12-11T00:24:00.000Z");
  assert.equal(h.cols.at(-1), "");
});

test("«Google → CRM»: valid rows, last duplicate wins, every bad row skipped with a reason", () => {
  const p = parseGoogleDaily(fx.daily, "2026-12-11");
  assert.equal(p.headerError, undefined);
  assert.equal(p.rows.length, 3);
  assert.equal(p.duplicates, 1);
  const dup = p.rows.find((r) => r.keywordId === "295774269009")!;
  assert.deepEqual([dup.spend, dup.impressions, dup.conversions], [70.1, 13, 1]);
  const comma = p.rows.find((r) => r.keywordId === "295593710373")!;
  assert.deepEqual([comma.spend, comma.currency, comma.impressions, comma.conversions], [103.79, "UAH", 28, 0.5]);
  const pmax = p.rows.find((r) => r.channel === "PERFORMANCE_MAX")!; // serial date, numeric id, no keyword
  assert.deepEqual([pmax.date, pmax.campaignId, pmax.adgroupId, pmax.keywordId, pmax.currency], ["2025-12-09", "24263613514", "", "", "USD"]);
  assert.deepEqual(p.skipped.map((s) => s.reason), [
    "немає campaign_id", "дата не у форматі YYYY-MM-DD", "spend — не число (потрібна крапка: 123.45)",
    "currency — не UAH / USD / EUR", "impressions — не ціле число ≥ 0", "дата в майбутньому",
  ]);
  assert.deepEqual(p.skipped.map((s) => s.row), [7, 8, 9, 10, 11, 12]);
});

test("«Google → CRM»: missing required columns → header error, nothing parsed", () => {
  const p = parseGoogleDaily([["date", "campaign_name", "spend"], ["2026-12-10", "x", 1]], "2026-12-11");
  assert.match(p.headerError!, /campaign_id, currency/);
  assert.equal(p.rows.length, 0);
});

test("«Google запити»: snapshot rows, duplicate key → last, bad rows skipped", () => {
  const p = parseSearchTerms(fx.terms);
  assert.equal(p.rows.length, 2);
  assert.equal(p.duplicates, 1);
  assert.equal(p.rows.find((r) => r.adgroup === "лендінг ціна")!.impressions, 33);
  assert.equal(p.skipped.length, 2);
  assert.equal(p.snapshotAt?.toISOString(), "2026-12-11T00:24:00.000Z");
});

test("«GA зміни»: the user column is never read; Kyiv time → UTC; dup ids collapse", () => {
  const p = parseChanges(fx.changes);
  assert.equal(p.rows.length, 3);
  assert.equal(p.duplicates, 1);
  assert.ok(!JSON.stringify(p.rows).includes("example.com"));
  assert.equal(p.rows[0].changedAt?.toISOString(), "2026-11-13T15:40:00.000Z"); // winter +2
  assert.equal(p.rows[1].changedAt?.toISOString(), "2026-07-01T06:00:00.000Z"); // summer +3
  assert.equal(p.rows[2].changedAt, null);                                       // unparsable time kept as raw text
  assert.equal(p.rows[2].rawTime, "вчора");
  assert.deepEqual(p.skipped, [{ row: 5, reason: "немає change_id" }]);
  assert.equal(changeTime(46000.5)?.toISOString(), "2025-12-09T10:00:00.000Z"); // serial 46000.5 = 2025-12-09 12:00 Kyiv
});

test("«GA аудит…»: header → value rows, empty cells / stamp column dropped", () => {
  const p = parseAudit("GA аудит: конверсії", fx.audit);
  assert.equal(p.rows.length, 2);
  assert.deepEqual(p.rows.map((r) => r.row), [2, 4]);
  assert.equal(p.rows[0].data.name, "alphadigitalua.com (web) purchase");
  assert.equal(p.rows[1].data.counting, 1);
  assert.deepEqual(p.columns, ["name", "category", "status", "type", "origin", "primary", "counting"]);
  assert.equal(p.snapshotAt?.toISOString(), "2026-12-11T00:24:00.000Z");
  const pii = parseAudit("GA аудит: x", [["campaign", "user", "email"], ["a", "test10@example.com", "test11@example.com"]]);
  assert.deepEqual(pii.rows[0].data, { campaign: "a" });
  assert.ok(isAuditSheet("GA аудит: ключі") && !isAuditSheet("GA зміни") && !isAuditSheet("Google → CRM"));
});
