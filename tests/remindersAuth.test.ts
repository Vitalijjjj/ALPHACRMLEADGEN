// /api/reminders is a cron endpoint: without `Authorization: Bearer $CRON_SECRET` → 401 (it used to answer anyone).
// The 401 path touches neither the DB nor Telegram.
import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

test("/api/reminders: 401 without the secret, with a wrong one, and when CRON_SECRET is not set", async () => {
  const prev = process.env.CRON_SECRET;
  try {
    process.env.CRON_SECRET = "test-cron-secret";
    const { GET } = await import("@/app/api/reminders/route");
    assert.equal((await GET(new NextRequest("http://x/api/reminders"))).status, 401);
    assert.equal((await GET(new NextRequest("http://x/api/reminders", { headers: { authorization: "Bearer wrong" } }))).status, 401);
    delete process.env.CRON_SECRET;
    assert.equal((await GET(new NextRequest("http://x/api/reminders", { headers: { authorization: "Bearer " } }))).status, 401);
    assert.equal((await GET(new NextRequest("http://x/api/reminders", { headers: { authorization: "Bearer undefined" } }))).status, 401);
  } finally {
    if (prev === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prev;
  }
});
