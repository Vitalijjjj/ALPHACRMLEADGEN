// Block 12 (night 17.12): Bot API — the token check and lead references (pure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenOk, parseRef } from "@/lib/botApiServer";

test("token: Bearer only, exact, a short or missing token never passes", () => {
  const t = "x".repeat(32);
  assert.equal(tokenOk(`Bearer ${t}`, t), true);
  assert.equal(tokenOk(`Bearer ${t}y`, t), false);
  assert.equal(tokenOk(t, t), false);
  assert.equal(tokenOk(null, t), false);
  assert.equal(tokenOk("Bearer short", "short"), false); // < 16 chars: the API stays closed
  assert.equal(tokenOk(`Bearer ${t}`, undefined), false);
});

test("lead ref: #123, 123, a cuid; nothing else", () => {
  assert.deepEqual(parseRef("#123"), { number: 123 });
  assert.deepEqual(parseRef("%23123"), { number: 123 });
  assert.deepEqual(parseRef("cmabc123def456ghi789jk"), { id: "cmabc123def456ghi789jk" });
  assert.equal(parseRef("../etc"), null);
  assert.equal(parseRef("Олена"), null);
});
