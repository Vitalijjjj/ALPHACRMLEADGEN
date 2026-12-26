import { test } from "node:test";
import assert from "node:assert/strict";
import { nbuDay } from "@/lib/kpServer";

test("курс НБУ — на дату створення КП за Києвом, ніколи не майбутню", () => {
  const today = new Date("2026-12-26T12:00:00Z");
  assert.equal(nbuDay(new Date("2026-12-20T09:00:00Z"), today), "2026-12-20", "an older КП keeps its own day");
  assert.equal(nbuDay(new Date("2026-12-26T12:00:00Z"), today), "2026-12-26");
  assert.equal(nbuDay(new Date("2027-01-03T12:00:00Z"), today), "2026-12-26", "a date in the future → today");
  assert.equal(nbuDay(new Date("2026-12-25T22:30:00Z"), new Date("2026-12-26T08:00:00Z")), "2026-12-26", "00:30 in Kyiv is already the 26th");
});
