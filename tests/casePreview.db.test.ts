// Block 8 on a LOCAL throwaway database (TRUNCATEs it). Opt-in: TEST_DB=1. A fake fetch stands in for mShots — no network.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("case previews: only case urls, placeholder not cached, real shot cached once, reset", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const P = await import("@/lib/casePreviewServer");
  await P.ensurePreviewTable();
  await db.$executeRawUnsafe(`TRUNCATE "CaseLink", "CasePreview"`);
  await db.caseLink.create({ data: { url: "https://barber.example.com" } });
  assert.equal(await P.isCaseUrl("https://barber.example.com"), true);
  assert.equal(await P.isCaseUrl("https://evil.example.com"), false);

  const asked: string[] = [];
  let real = false;
  const fake = (async (u: string) => {
    asked.push(String(u));
    return real ? new Response(new Uint8Array(5000), { headers: { "content-type": "image/jpeg" } })
      : new Response(new Uint8Array(5000), { headers: { "content-type": "image/gif" } });
  }) as typeof fetch;
  assert.equal(await P.fetchPreview("https://barber.example.com", fake), null); // still rendering
  assert.equal(await P.cachedPreview("https://barber.example.com"), null);
  real = true;
  const hit = await P.fetchPreview("https://barber.example.com", fake);
  assert.ok(hit && hit.img.length === 5000);
  assert.equal((await P.cachedPreview("https://barber.example.com"))?.img.length, 5000);
  assert.ok(asked.every((u) => u.startsWith("https://s.wordpress.com/mshots/v1/https%3A%2F%2Fbarber.example.com")));
  const v = await P.previewVersions(["https://barber.example.com"]);
  assert.ok(v["https://barber.example.com"] > 0);
  await P.resetPreview("https://barber.example.com", fake);
  assert.equal(await P.cachedPreview("https://barber.example.com"), null);
  assert.ok(asked.at(-1)!.endsWith("&requeue=true"));
});
