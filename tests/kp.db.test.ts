// КП-презентація on a LOCAL throwaway database (name ends with _test; TRUNCATEs) + a temp folder as the hosting. Opt-in: TEST_DB=1.
// KP_HOSTING_OUT=<dir> keeps a published fake КП there (for screenshots; the PHP side is checked end to end by scripts/kp-e2e-docker.sh).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcryptjs";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("КП: not published without the required data; published once all is there; no CRM in the HTML; PIN; same address; unpublish; tracking", { skip }, async () => {
  process.env.APP_URL = "https://alphacrmleadgen.vercel.app";
  process.env.KP_TRACK_SECRET = "test-kp-track-secret";
  process.env.KP_PUBLISH_ENABLED = "1";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const K = await import("@/lib/kpServer");
  const A = await import("@/lib/callAnalysisServer");
  const { setKpPublisher, localPublisher, unguard } = await import("@/lib/kpPublisher");
  await K.ensureKpSchema();
  const { ensureOutbox } = await import("@/lib/botOutboxServer");
  await ensureOutbox();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "BotOutbox", "LeadCall", "CallAnalysis", "KpPage", "KpEvent" CASCADE`);
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });
  const keep = process.env.KP_HOSTING_OUT;
  const root = keep || mkdtempSync(join(tmpdir(), "kp-host-"));
  setKpPublisher(localPublisher(root));
  try {
    const lead = await db.lead.create({ data: { name: "Олена", projectName: "Квіткова Лавка", phone: "380991112233", status: "QUALIFIED", tags: [], usedServices: [], customFields: { secret: "x" } } });
    // 1. nothing yet → blocked, the card says what is missing, the owner gets a push
    const r1 = await K.afterKpStage({ id: lead.id, status: "PROPOSAL" });
    assert.ok(r1 && !r1.ok && "missing" in r1);
    assert.deepEqual((r1 as { missing: string[] }).missing, ["тип сайту", "ціна (сума в ліді або «від …»)", "терміни", "хоча б одне підтверджене поле з AI-розбору розмови"]);
    assert.equal((await K.getKp(lead.id))?.status, "blocked");
    assert.equal(existsSync(join(root, "kp")), false, "no files on the hosting");
    assert.match((await db.activity.findFirstOrThrow({ where: { leadId: lead.id }, orderBy: { createdAt: "desc" } })).content, /^КП не створено: бракує тип сайту/);
    assert.equal((await db.$queryRaw<{ type: string }[]>`SELECT "type" FROM "BotOutbox"`)[0]?.type, "kp.blocked");
    assert.equal(await K.afterKpStage({ id: lead.id, status: "QUALIFIED" }), null, "other stages do nothing");

    // 2. a confirmed analysis + the lead's amount, type, deadline → published
    await db.lead.update({ where: { id: lead.id }, data: { amount: 650, currency: "EUR", service: "АІ каталог", projectDeadline: "до 15 лютого" } });
    const callId = "call_0123456789abcdef01234567";
    await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","status","segments","text","language") VALUES (${callId}, ${lead.id}, 'done', '[]'::jsonb, '', 'uk')`;
    const an = await A.saveAnalysis(callId, { summary: "Квітковий магазин у Львові продає через Instagram. Потрібен сайт-каталог.", needs: ["заявки з Google", "каталог букетів"], niche: "квіти",
      pages: [{ name: "Головна", blocks: ["Перший екран", "Хіти", "Відгуки"] }, { name: "Каталог", blocks: ["Фільтри"] }], languages: ["uk", "en"], budget: "до 600 €" });
    assert.equal(an.status, 200);
    if (an.status !== 200) return;
    for (const f of ["summary", "needs", "pages", "languages"]) await A.decide(an.id, f, "apply", undefined, "owner");
    await A.decide(an.id, "budget", "reject", undefined, "owner");
    const r2 = await K.publishKp(lead.id);
    assert.ok(r2.ok, JSON.stringify(r2));
    if (!r2.ok) return;
    assert.match(r2.slug, /^[A-Za-z0-9]{40}$/);
    const html = unguard(readFileSync(join(root, "kp", r2.slug, "page.php"), "utf8"));
    // the hosting gets index.php (→ gate.php), page.php and meta.php — direct requests to the last two answer 404 (no .htaccess needed)
    assert.match(readFileSync(join(root, "kp", r2.slug, "index.php"), "utf8"), new RegExp(`define\\('KP_SLUG', '${r2.slug}'\\);\\nrequire dirname\\(__DIR__\\) \\. '/gate\\.php';`));
    assert.match(readFileSync(join(root, "kp", r2.slug, "page.php"), "utf8"), /^<\?php defined\('KP_GATE'\) \|\| \(http_response_code\(404\) and exit\); \?>\n<!doctype html>/);
    for (const bad of ["alphacrmleadgen", "vercel", lead.id, "customFields", "siteStructure", "projectDeadline", "leadId", "/api/leads", "до 600 €"]) assert.equal(html.includes(bad), false, `HTML has «${bad}»`);
    assert.match(html, /<meta name="robots" content="noindex,nofollow/);
    assert.match(html, /<meta name="referrer" content="no-referrer">/);
    assert.match(html, /Квіткова Лавка/);
    assert.match(html, /650 €/);
    assert.match(html, /utm_source=kp&amp;utm_medium=proposal/);
    assert.match(html, /fetch\('\/api\/kp-track'/);
    // КП v2: cover, idea, structure (3 blocks → described right there, no «Блоки детально»), pages, cases, leads, why, timeline, price,
    // payment, start (feature / hosting / later — no data → not shown)
    assert.equal((html.match(/<section /g) ?? []).length, 11, "11 slides with data");
    assert.ok(!html.includes('data-key="blocks'), "≤ 6 blocks: no separate «Блоки детально»");
    assert.equal(html.includes('data-key="hosting"'), false, "no hosting price in the settings → no «Хостинг» slide");
    const meta = JSON.parse(unguard(readFileSync(join(root, "kp", r2.slug, "meta.php"), "utf8")));
    assert.equal(meta.pin, null);
    assert.ok(new Date(meta.expiresAt).getTime() - Date.now() > 29 * 86_400_000);

    // 3. PIN → bcrypt $2y$ in meta.php; republish keeps the address
    assert.equal((await K.setKpOptions(lead.id, { pin: "12a4" })).ok, false);
    const r3 = await K.setKpOptions(lead.id, { pin: "4821", ttlDays: 14 });
    assert.ok(r3.ok);
    const meta2 = JSON.parse(unguard(readFileSync(join(root, "kp", r2.slug, "meta.php"), "utf8")));
    assert.match(meta2.pin, /^\$2y\$/);
    assert.ok(await bcrypt.compare("4821", meta2.pin.replace(/^\$2y\$/, "$2b$")));
    assert.ok(new Date(meta2.expiresAt).getTime() - Date.now() < 15 * 86_400_000);
    assert.equal((await K.getKp(lead.id))?.slug, r2.slug, "the same address");

    // 4. tracking (from kp-track.php): auth, unknown slug, events, pushes once, stats
    const route = await import("@/app/api/kp/track/route");
    const { NextRequest } = await import("next/server");
    const tr = (body: unknown, secret: string | null = "test-kp-track-secret") => route.POST(new NextRequest("http://x/api/kp/track", { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-kp-secret": secret } : {}) }, body: JSON.stringify(body) }));
    assert.equal((await tr({ k: r2.slug, ev: "open" }, null)).status, 401);
    assert.equal((await tr({ k: r2.slug, ev: "open" }, "wrong-secret-wrong-secret")).status, 401);
    assert.equal((await tr({ k: "A".repeat(40), ev: "open" })).status, 404);
    assert.equal((await tr({ k: r2.slug, ev: "hack" })).status, 400);
    assert.equal((await tr({ k: r2.slug, ev: "open", dev: "mobile", sid: "s1" })).status, 204);
    await tr({ k: r2.slug, ev: "open", sid: "s2" });
    await tr({ k: r2.slug, ev: "slide", i: 9, key: "price", sec: 42 });
    await tr({ k: r2.slug, ev: "slide", i: 9, key: "price", sec: 8 });
    await tr({ k: r2.slug, ev: "click", target: "more_projects", i: 5 });
    await tr({ k: r2.slug, ev: "click", target: "discuss", i: 10 });
    const card = await K.kpCard(lead.id);
    assert.equal(card?.stats.opens, 2);
    assert.equal(card?.stats.maxSlide, 10);
    assert.equal(card?.stats.priceSec, 50);
    assert.deepEqual(card?.stats.clicks, { more_projects: 1, discuss: 1 });
    assert.equal(card?.url, `https://www.alphadigitalua.com/kp/${r2.slug}/`);
    const pushes = (await db.$queryRaw<{ type: string }[]>`SELECT "type" FROM "BotOutbox" ORDER BY "createdAt"`).map((x) => x.type);
    assert.deepEqual(pushes.filter((t) => t.startsWith("kp.") && t !== "kp.blocked"), ["kp.opened", "kp.price_viewed", "kp.discuss_clicked"], "first open once, price once");
    const kpText = (await db.$queryRaw<{ type: string; payload: { text: string; lead: { id: string } } }[]>`SELECT "type","payload" FROM "BotOutbox" WHERE "type" LIKE 'kp.%' ORDER BY "createdAt"`);
    assert.match(kpText.find((x) => x.type === "kp.opened")!.payload.text, /^КП відкрито вперше: Олена \(#\d+\)$/);
    assert.match(kpText.find((x) => x.type === "kp.discuss_clicked")!.payload.text, /«Обговорити»/);
    // a return after 24 h+
    await db.$executeRaw`UPDATE "KpEvent" SET "at" = "at" - INTERVAL '2 days'`;
    await tr({ k: r2.slug, ev: "open", sid: "s3" });
    assert.ok((await db.$queryRaw<{ type: string }[]>`SELECT "type" FROM "BotOutbox"`).some((x) => x.type === "kp.returned"));

    // 5. expired → tracking ignored; unpublish removes the files
    await db.$executeRaw`UPDATE "KpPage" SET "expiresAt" = NOW() - INTERVAL '1 hour' WHERE "leadId" = ${lead.id}`;
    assert.equal((await tr({ k: r2.slug, ev: "open" })).status, 404);
    if (!keep) {
      assert.equal(await K.unpublishKp(lead.id), true);
      assert.equal(existsSync(join(root, "kp", r2.slug)), false);
      assert.equal((await K.getKp(lead.id))?.status, "unpublished");
    } else {
      // keep a fresh, PIN-less fake КП for the PHP / screenshot check
      await K.setKpOptions(lead.id, { pin: null, ttlDays: 30 });
      await K.publishKp(lead.id);
      console.log(`KP_SLUG=${r2.slug}`);
    }
  } finally {
    setKpPublisher(null);
    if (!keep) rmSync(root, { recursive: true, force: true });
    if (!keep) await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "BotOutbox", "LeadCall", "CallAnalysis", "KpPage", "KpEvent" CASCADE`);
  }
});
