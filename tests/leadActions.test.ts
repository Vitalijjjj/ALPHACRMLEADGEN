import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { LEAD_ACTIONS_MIGRATIONS } from "@/lib/leadActionsSchema";
import { splitSql } from "@/lib/contextSchema";
import { asActionDays, asListSort, byLastAction, withinActionDays } from "@/lib/leadActions";

for (const m of LEAD_ACTIONS_MIGRATIONS) {
  test(`${m.name}: lazy SQL = migration.sql, ONLY a new table / indexes, idempotent`, () => {
    assert.equal(m.sql, readFileSync(`prisma/migrations/${m.name}/migration.sql`, "utf8"));
    const stmts = splitSql(m.sql);
    for (const stmt of stmts) {
      assert.match(stmt, /^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS "/, stmt.slice(0, 60));
      assert.doesNotMatch(stmt.replace(/ON (DELETE|UPDATE) CASCADE/g, ""), /\b(ALTER|DROP|DELETE|UPDATE|TRUNCATE)\b/i);
    }
    assert.deepEqual(stmts.filter((s) => /^CREATE TABLE/.test(s)).map((s) => /"(\w+)"/.exec(s)![1]), ["LeadAction"]);
  });
}

test("stored choice: anything unknown → the default (by the last inquiry, all leads)", () => {
  assert.equal(asListSort("action"), "action");
  for (const v of [null, "", "x", "inquiry"]) assert.equal(asListSort(v), "inquiry");
  assert.equal(asActionDays("7"), 7);
  for (const v of [null, "", "2", "abc", "0"]) assert.equal(asActionDays(v), 0);
});

test("filter «Дії за N днів» and sort «За останньою дією»", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const h = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const leads = [{ id: "a", lastActionAt: h(30) }, { id: "b", lastActionAt: null }, { id: "c", lastActionAt: h(2) }, { id: "d", lastActionAt: h(24 * 10) }, { id: "e" }];
  assert.deepEqual(withinActionDays(leads, 0, now).map((l) => l.id), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(withinActionDays(leads, 1, now).map((l) => l.id), ["c"]);
  assert.deepEqual(withinActionDays(leads, 7, now).map((l) => l.id), ["a", "c"]);
  assert.deepEqual(withinActionDays(leads, 30, now).map((l) => l.id), ["a", "c", "d"]);
  // stable: leads without an action keep their order, after the others
  assert.deepEqual([...leads].sort(byLastAction).map((l) => l.id), ["c", "a", "d", "b", "e"]);
});
