// Bot API core (pure): retries, stale reminders, test mode copies, digest.batch, phone masking, OpenAPI from the registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "fs";
import { BATCH_THRESHOLD, LEASE_MS, MAX_ATTEMPTS, RETRY_MINUTES, STALE_MS, maskPhone, openapi, planClaim, publicId, rawId, retryAt, type OutRow, type Person } from "@/lib/botCore";

const NOW = new Date("2026-12-18T11:00:00Z");
const OWNER = { telegramId: 717526393, name: "Артур" };
const PEOPLE: Person[] = [{ ...OWNER, userId: "owner", role: "Власник" }, { telegramId: 111, name: "Ігор", userId: "u1", role: "Співробітник" }];
let n = 0;
const ctx = (testMode: boolean) => ({ testMode, owner: OWNER, people: PEOPLE, newId: () => `new${++n}`, url: (p: string) => `https://crm.example.com${p}` });
const row = (id: string, type: string, to = OWNER, o: Partial<OutRow> = {}): OutRow => ({ id, type, dueAt: NOW, attempts: 0, payload: { recipients: [to], chatId: null, buttons: ["done", "open"], task: { code: `T-${id}`, title: id, url: "u" } }, ...o });

test("rules: lease 2 min, retries 1 / 5 / 30 min then failed, ids evt_…", () => {
  assert.equal(LEASE_MS, 120_000);
  assert.deepEqual([...RETRY_MINUTES], [1, 5, 30]);
  assert.equal(retryAt(1, NOW)!.toISOString(), "2026-12-18T11:01:00.000Z");
  assert.equal(retryAt(2, NOW)!.toISOString(), "2026-12-18T11:05:00.000Z");
  assert.equal(retryAt(3, NOW)!.toISOString(), "2026-12-18T11:30:00.000Z");
  assert.equal(retryAt(MAX_ATTEMPTS, NOW), null);
  assert.equal(publicId("abc"), "evt_abc"); assert.equal(rawId("evt_abc"), "abc"); assert.equal(rawId("abc"), "abc");
});

test("stale: reminders older than 6 h are closed, a new lead is not", () => {
  const old = new Date(NOW.getTime() - STALE_MS - 1000);
  const p = planClaim([row("a", "task.due", OWNER, { dueAt: old }), row("b", "meeting.reminder", OWNER, { dueAt: old }), row("c", "lead.new", OWNER, { dueAt: old }), row("d", "task.due")], NOW, ctx(false));
  assert.deepEqual(p.close.map((c) => [c.id, c.reason]), [["a", "expired: stale reminder"], ["b", "expired: stale reminder"]]);
  assert.deepEqual(p.serve.map((r) => r.id), ["c", "d"]);
});

test("test mode: an event for another person → a copy to the owner with testFor and only «open»; the owner's own stays", () => {
  const p = planClaim([row("a", "task.due", { telegramId: 111, name: "Ігор" }), row("b", "task.due")], NOW, ctx(true));
  assert.deepEqual(p.close, [{ id: "a", reason: "suppressed: test mode (copied to the owner)" }]);
  const copy = p.create[0];
  assert.deepEqual(copy.payload.recipients, [OWNER]);
  assert.deepEqual(copy.payload.buttons, ["open"]);
  assert.deepEqual(copy.payload.testFor, { name: "Ігор", role: "Співробітник" });
  assert.deepEqual(p.serve.map((r) => r.id).sort(), [copy.id, "b"].sort());
  // off: as is
  assert.deepEqual(planClaim([row("a", "task.due", { telegramId: 111, name: "Ігор" })], NOW, ctx(false)).serve.map((r) => r.id), ["a"]);
});

test(`digest: more than ${BATCH_THRESHOLD} events to one person in a claim → one digest.batch; meeting reminders never grouped`, () => {
  const rows = [1, 2, 3, 4, 5, 6].map((i) => row(`t${i}`, i <= 4 ? "task.due" : "lead.new"));
  rows.push(row("m", "meeting.reminder"));
  const p = planClaim(rows, NOW, ctx(false));
  const batch = p.create.find((r) => r.type === "digest.batch")!;
  assert.ok(batch);
  assert.equal(batch.payload.count, 6);
  assert.deepEqual(batch.payload.counts, { leads: 2, tasks: 4, meetings: 0, other: 0 });
  assert.deepEqual(batch.payload.buttons, ["open"]);
  assert.equal((batch.payload.items as unknown[]).length, 6);
  assert.deepEqual(p.serve.map((r) => r.type).sort(), ["digest.batch", "meeting.reminder"]);
  assert.equal(p.close.filter((c) => c.reason === `grouped into evt_${batch.id}`).length, 6);
  // exactly 5 → not grouped
  assert.equal(planClaim([1, 2, 3, 4, 5].map((i) => row(`x${i}`, "task.due")), NOW, ctx(false)).create.length, 0);
});

test("phones masked unless dialing is the point", () => {
  assert.equal(maskPhone("+380 67 123 45 12"), "+380 67 ••• •• 12");
  assert.equal(maskPhone("+48 600 100 200"), "+486 ••• 00");
  assert.equal(maskPhone("12345"), "+123 ••• (неповний)");
  assert.equal(maskPhone(null), null);
});

test("OpenAPI 3.1 from the registry; every endpoint has its route file; errors are { ok:false, error, code }", async () => {
  const { REGISTRY, openapiDoc } = await import("@/lib/botApi");
  const doc = openapiDoc("https://crm.example.com") as { openapi: string; paths: Record<string, Record<string, { parameters: { name: string; required: boolean }[] }>> };
  assert.equal(doc.openapi, "3.1.0");
  for (const e of REGISTRY) {
    const p = e.path.replace(/\[(\w+)\]/g, "{$1}");
    const opn = doc.paths[p]?.[e.method.toLowerCase()];
    assert.ok(opn, `${e.method} ${p} in openapi`);
    const h = opn.parameters.find((x) => x.name === "X-Acting-Telegram-Id");
    assert.equal(!!h?.required, e.acting === "required", `${p}: acting`);
    const file = `src/app${e.path}/route.ts`;
    assert.ok(existsSync(file), file);
    assert.match(readFileSync(file, "utf8"), new RegExp(`export const ${e.method} = serve\\("${e.method}", "${e.path.replace(/[[\]]/g, "\\$&")}"\\)`));
  }
  assert.ok(doc.paths["/api/bot/openapi.json"]);
  const small = openapi([{ method: "POST", path: "/api/bot/x/[id]", summary: "s", acting: "required", errors: { 409: "conflict" } }], "s") as { paths: Record<string, { post: { responses: Record<string, unknown>; parameters: { name: string }[] } }> };
  assert.ok(small.paths["/api/bot/x/{id}"].post.responses[409]);
  assert.deepEqual(small.paths["/api/bot/x/{id}"].post.parameters.map((p) => p.name), ["id", "X-Acting-Telegram-Id"]);
  // no Telegram calls and no new cron
  for (const f of ["src/lib/botApi.ts", "src/lib/botOutboxServer.ts", "src/lib/ownerBotServer.ts", "src/lib/botAuthServer.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /api\.telegram\.org|setWebhook|OWNER_BOT_TOKEN/);
  assert.doesNotMatch(readFileSync("vercel.json", "utf8"), /\/api\/bot/);
});

test("digest: transcript.ready is never folded (the bot needs call.id + answer url); chat.message pushes are", () => {
  const rows = [1, 2, 3, 4, 5, 6].map((i) => row(`c${i}`, "chat.message"));
  rows.push(row("tr", "transcript.ready"));
  const p = planClaim(rows, NOW, ctx(false));
  const batch = p.create.find((r) => r.type === "digest.batch")!;
  assert.equal(batch.payload.count, 6);
  assert.deepEqual(p.serve.map((r) => r.type).sort(), ["digest.batch", "transcript.ready"]);
  assert.ok(!p.close.some((c) => c.id === "tr"));
});
