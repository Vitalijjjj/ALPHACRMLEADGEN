// Block 2 (night 17.12): Google Ads spend → cashflow — the plan (pure): per day × campaign, idempotent, a changed day is corrected,
// a manual «Google Ads» day stays manual, the start date, zero spend skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gadsComment, gadsIdOf, normalizeGadsCash, planGadsCash, type GSpendRow, type OwnTx } from "@/lib/gadsCash";

const R = (day: string, cid: string, uah: number, o: Partial<GSpendRow> = {}): GSpendRow => ({ day, cid, name: `Camp ${cid}`, uah, amt: uah, cur: "UAH", ...o });
const rows = [R("2026-12-01", "111", 500), R("2026-12-01", "222", 250.555), R("2026-12-02", "111", 0), R("2026-12-02", "222", 300), R("2026-11-20", "111", 99)];
const base = { manualDays: new Set<string>(), accountId: "a_g", from: "2026-12-01", campaignOf: (n: string) => (n === "Camp 111" ? "c111" : null) };

test("first run: one expense per day × campaign from the start date, ₴ rounded to kopecks, zero days skipped", () => {
  const p = planGadsCash({ ...base, rows, own: [] });
  assert.deepEqual(p.create.map((c) => [c.day, c.uah, c.adCampaignId]), [["2026-12-01", 500, "c111"], ["2026-12-01", 250.56, null], ["2026-12-02", 300, null]]);
  assert.equal(p.days, 2);
  assert.equal(p.uah, 1050.56);
  assert.equal(gadsIdOf(p.create[0].comment), "111");
});

test("second run: nothing to do; a changed day is corrected; a vanished row is removed", () => {
  const p1 = planGadsCash({ ...base, rows, own: [] });
  const own: OwnTx[] = p1.create.map((c, i) => ({ id: `t${i}`, day: c.day, amount: c.uah, accountId: "a_g", adCampaignId: c.adCampaignId, comment: c.comment }));
  const again = planGadsCash({ ...base, rows, own });
  assert.deepEqual([again.create.length, again.update.length, again.remove.length], [0, 0, 0]);
  const changed = planGadsCash({ ...base, rows: rows.map((r) => (r.day === "2026-12-02" && r.cid === "222" ? { ...r, uah: 320, amt: 320 } : r)), own });
  assert.deepEqual(changed.update, [{ id: "t2", uah: 320, comment: gadsComment({ name: "Camp 222", amt: 320, cur: "UAH", cid: "222" }) }]);
  const gone = planGadsCash({ ...base, rows: rows.filter((r) => r.cid !== "222"), own });
  assert.deepEqual(gone.remove.sort(), ["t1", "t2"]);
});

test("a day with a manual «Google Ads» expense stays manual (no double count); our row of that day is removed", () => {
  const p1 = planGadsCash({ ...base, rows, own: [] });
  const own: OwnTx[] = p1.create.map((c, i) => ({ id: `t${i}`, day: c.day, amount: c.uah, accountId: "a_g", adCampaignId: c.adCampaignId, comment: c.comment }));
  const p = planGadsCash({ ...base, rows, own, manualDays: new Set(["2026-12-01"]) });
  assert.deepEqual(p.manualDays, ["2026-12-01"]);
  assert.deepEqual(p.remove.sort(), ["t0", "t1"]);
  assert.equal(p.uah, 300);
});

test("settings: off by default, junk ignored", () => {
  assert.deepEqual(normalizeGadsCash(null), { enabled: false, accountId: "", from: "" });
  assert.deepEqual(normalizeGadsCash({ enabled: "true", accountId: " a ", from: "12.01.2026" }), { enabled: false, accountId: "a", from: "" });
});
