// Block 10 (night 17.12): Settings grouped by themes — every old tab is still there (in exactly one group), search works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GROUPS, GROUP_TABS, ITEMS, searchSettings, groupOfTab, type SettingsTab } from "@/lib/settingsIndex";

const OLD_TABS: SettingsTab[] = ["stages", "fields", "close", "processes", "tasks", "access"];

test("the 7 groups in the owner's order; every old tab in exactly one group", () => {
  assert.deepEqual(GROUPS.map((g) => g.label), ["Воронки й стадії", "Поля картки", "Джерела й реклама", "Інтеграції", "Зв'язок і КП", "Податки й гроші", "Команда і доступ", "Службове"]);
  for (const t of OLD_TABS) assert.equal(Object.values(GROUP_TABS).filter((x) => x.includes(t)).length, 1, t);
  assert.equal(groupOfTab("access"), "team");
});

test("every block of the old page has a place (nothing dropped)", () => {
  for (const id of ["funnels", "stages", "close", "processes", "tasks", "fields", "budget", "sourceRename", "duplicates", "gadsCash", "sync", "access", "unknown", "legacy", "reset"])
    assert.ok(ITEMS.some((i) => i.id === id), id);
});

test("search: words, apostrophes, owner-only items hidden from others", () => {
  assert.deepEqual(searchSettings("дубл", true).map((i) => i.id), ["duplicates"]);
  assert.ok(searchSettings("де побачили", true).some((i) => i.id === "fields"));
  assert.ok(searchSettings("ga4", true).some((i) => i.id === "sync"));
  assert.ok(!searchSettings("ga4", false).some((i) => i.id === "sync"));
  assert.deepEqual(searchSettings("   ", true), []);
});
