// Block 3 (night 17.12): desktop sidebar modes — Ctrl/Cmd+\ cycle, stored mode applied before the first paint, junk → full.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asMode, nextOnShortcut, SIDEBAR_BOOT, SIDEBAR_KEY } from "@/lib/sidebarMode";

test("shortcut: full ↔ the last collapsed mode (rail by default)", () => {
  assert.equal(nextOnShortcut("full", "rail"), "rail");
  assert.equal(nextOnShortcut("full", "hidden"), "hidden");
  assert.equal(nextOnShortcut("full", "full"), "rail");
  assert.equal(nextOnShortcut("rail", "rail"), "full");
  assert.equal(nextOnShortcut("hidden", "hidden"), "full");
});

test("stored value: only full / rail / hidden, anything else → full", () => {
  assert.equal(asMode("rail"), "rail");
  assert.equal(asMode("hidden"), "hidden");
  assert.equal(asMode("wide"), "full");
  assert.equal(asMode(null), "full");
});

test("boot script: sets html[data-sidebar] from storage before paint; full / junk / no storage leave it unset", () => {
  const run = (stored: string | null, throws = false) => {
    const dataset: Record<string, string> = {};
    const localStorage = { getItem: (k: string) => { if (throws) throw new Error("blocked"); return k === SIDEBAR_KEY ? stored : null; } };
    new Function("localStorage", "document", SIDEBAR_BOOT)(localStorage, { documentElement: { dataset } });
    return dataset.sidebar;
  };
  assert.equal(run("rail"), "rail");
  assert.equal(run("hidden"), "hidden");
  assert.equal(run("full"), undefined);
  assert.equal(run("<script>"), undefined);
  assert.equal(run(null, true), undefined);
});
