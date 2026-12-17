// Block 4 (night 17.12): «Фільтри / сортування» — the counter, and the default sort is unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { activeSortCount, asActionDays, asListSort, withinActionDays } from "@/lib/leadActions";

test("counter: 0 by default; +1 for «За останньою дією», +1 for «Дії за N днів»", () => {
  assert.equal(activeSortCount("inquiry", 0), 0);
  assert.equal(activeSortCount("action", 0), 1);
  assert.equal(activeSortCount("inquiry", 7), 1);
  assert.equal(activeSortCount("action", 30), 2);
});

test("defaults unchanged: nothing stored → «За останнім зверненням», all leads", () => {
  assert.equal(asListSort(null), "inquiry");
  assert.equal(asActionDays(null), 0);
  const leads = [{ id: 1, lastActionAt: null }, { id: 2, lastActionAt: new Date() }];
  assert.deepEqual(withinActionDays(leads, 0), leads);
});
