// КП — наскрізна перевірка в Docker (запускає scripts/kp-e2e-docker.sh, KP_E2E=1): локальний FTPS-контейнер (vsftpd, явний TLS) замість FTP-акаунта Hostinger →
// «Опублікувати» в CRM → файли на «хостингу» → сторінку віддає справжній kp/gate.php (php:8.3-apache) → перегляд іде в
// api/kp-track.php → сервер-сервер у CRM (/api/kp/track, тут — тимчасовий HTTP-сервер з тим самим обробником) → push
// kp.opened у черзі бота. Плюс PIN, 410 після терміну, зняття з публікації. База — локальна *_test (TRUNCATE).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.KP_E2E === "1" && process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "only via scripts/kp-e2e-docker.sh (KP_E2E=1, local *_test DB)";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });
const SITE = process.env.KP_E2E_SITE ?? "http://127.0.0.1:8091";
const HOSTING = process.env.KP_E2E_HOSTING ?? "";
const CRM_PORT = Number(process.env.KP_E2E_CRM_PORT ?? 8093);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("КП через FTPS → сайт (gate.php) → трекінг у CRM → push; PIN; 410; зняття", { skip, timeout: 120_000 }, async () => {
  process.env.KP_PUBLISH_ENABLED = "1";
  process.env.KP_TRACK_SECRET = "e2e-kp-track-secret";
  process.env.APP_URL = "https://alphacrmleadgen.vercel.app";
  delete process.env.KP_LOCAL_DIR;
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const K = await import("@/lib/kpServer");
  const A = await import("@/lib/callAnalysisServer");
  const { ensureOutbox } = await import("@/lib/botOutboxServer");
  const { kpPublisher, ftpsEnv, ftpsPublisher } = await import("@/lib/kpPublisher");
  const route = await import("@/app/api/kp/track/route");
  const { NextRequest } = await import("next/server");
  await K.ensureKpSchema();
  await ensureOutbox();
  K.setNbuRate(null);
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "BotOutbox", "LeadCall", "CallAnalysis", "KpPage", "KpEvent", "KpDoc" CASCADE`);
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });
  const ftp = ftpsEnv();
  assert.ok(ftp, "KP_FTP_* set by the script");
  assert.ok(kpPublisher(), "the FTPS publisher (no KP_LOCAL_DIR)");
  // the certificate is always verified: without the trusted CA the upload is refused before the login is sent
  await assert.rejects(ftpsPublisher({ ...ftp!, ca: undefined }).put("A".repeat(40), { "index.php": "x" }), /self[- ]signed|certificate/i);
  await assert.rejects(ftpsPublisher({ ...ftp!, password: "wrong-password" }).put("A".repeat(40), { "index.php": "x" }), /530|Login|incorrect/i);

  // the CRM side of the tracking: the real route handler behind a temporary HTTP server (kp-track.php → here)
  const got: string[] = [];
  const srv = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await route.POST(new NextRequest(`http://crm.local${req.url}`, { method: "POST", headers: req.headers as Record<string, string>, body: Buffer.concat(chunks).toString("utf8") }));
    got.push(`${req.url} ${r.status}`);
    res.writeHead(r.status); res.end();
  });
  await new Promise<void>((r) => srv.listen(CRM_PORT, "0.0.0.0", () => r()));
  try {
    const lead = await db.lead.create({ data: { name: "Ірина", projectName: "Усмішка", amount: 450, currency: "EUR", service: "Лендинг", projectDeadline: "3 тижні", phone: "380990000000", status: "QUALIFIED", tags: [], usedServices: [] } });
    const callId = "call_e2e000000000000000000a";
    await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","status","segments","text","language") VALUES (${callId}, ${lead.id}, 'done', '[]'::jsonb, '', 'uk')`;
    const an = await A.saveAnalysis(callId, { niche: "стоматологія", pages: [{ name: "Лендинг", blocks: ["Перший екран", "Лікарі", "Відгуки", "Форма запису"] }], kpDraft: { concept: "Довіра до лікаря", problem: "Записів мало" } });
    assert.equal(an.status, 200);
    if (an.status === 200) for (const f of ["niche", "pages", "kpDraft"]) await A.decide(an.id, f, "apply", undefined, "owner");

    // 1. «Опублікувати» → FTPS
    const pub = await K.publishKp(lead.id, { reason: "manual" });
    assert.ok(pub.ok, JSON.stringify(pub));
    if (!pub.ok) return;
    for (const f of ["index.php", "page.php", "meta.php"]) assert.ok(existsSync(join(HOSTING, "kp", pub.slug, f)), `${f} uploaded via FTPS`);
    const onDisk = readFileSync(join(HOSTING, "kp", pub.slug, "page.php"), "utf8");
    for (const bad of ["alphacrmleadgen", "vercel", lead.id, "/api/leads", "customFields"]) assert.equal(onDisk.includes(bad), false, `no «${bad}» in the uploaded page`);

    // 2. the site: gate.php serves it, headers, nothing else is reachable
    const page = await fetch(`${SITE}/kp/${pub.slug}/`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    const html = await page.text();
    assert.match(html, /<meta name="robots" content="noindex,nofollow/);
    assert.ok(html.includes("Довіра до лікаря") && !html.includes(lead.id) && !html.includes("alphacrmleadgen"));
    assert.equal((await fetch(`${SITE}/kp/${pub.slug}`, { redirect: "manual" })).status, 301, "/kp/<slug> → /kp/<slug>/ (Apache)");
    for (const p of [`kp/${pub.slug}/page.php`, `kp/${pub.slug}/meta.php`, "kp/", `kp/gate.php`]) assert.equal((await fetch(`${SITE}/${p}`)).status, 404, `${p} → 404`);
    assert.equal((await fetch(`${SITE}/kp/${"A".repeat(40)}/`)).status, 404);

    // 3. tracking: browser → site /api/kp-track → CRM /api/kp/track → KpEvent + push kp.opened
    const ev = (o: Record<string, unknown>, origin: string | null = SITE) => fetch(`${SITE}/api/kp-track`, { method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ k: pub.slug, sid: "e2esid01", dev: "desktop", ...o }) });
    assert.equal((await ev({ ev: "open" }, null)).status, 403, "no Origin");
    assert.equal((await ev({ ev: "open" }, "https://evil.example")).status, 403, "foreign Origin");
    assert.equal((await ev({ ev: "open", n: 11 })).status, 204);
    assert.equal((await ev({ ev: "slide", i: 9, key: "price", sec: 14 })).status, 204);
    for (let t = 0; t < 40; t++) {
      const n = Number((await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "KpEvent" WHERE "leadId" = ${lead.id}`)[0].n);
      if (n >= 2) break;
      await wait(250);
    }
    const events = await db.$queryRaw<{ kind: string; key: string | null }[]>`SELECT "kind","key" FROM "KpEvent" WHERE "leadId" = ${lead.id} ORDER BY "at"`;
    assert.deepEqual(events.map((e) => e.kind), ["open", "slide"], `events reached the CRM (${got.join(", ")})`);
    const pushes = (await db.$queryRaw<{ type: string }[]>`SELECT "type" FROM "BotOutbox" ORDER BY "createdAt"`).map((x) => x.type);
    assert.ok(pushes.includes("kp.opened") && pushes.includes("kp.price_viewed"), `push to the owner's bot: ${pushes.join(", ")}`);
    const card = await K.kpCard(lead.id);
    assert.equal(card?.stats.opens, 1);

    // 4. PIN: re-uploaded via FTPS; 401 → wrong 401 → right 303 + cookie → 200
    const withPin = await K.setKpOptions(lead.id, { pin: "4821" });
    assert.ok(withPin.ok, JSON.stringify(withPin));
    assert.equal((await fetch(`${SITE}/kp/${pub.slug}/`)).status, 401);
    const bad = await fetch(`${SITE}/kp/${pub.slug}/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "pin=1111", redirect: "manual" });
    assert.equal(bad.status, 401);
    const ok = await fetch(`${SITE}/kp/${pub.slug}/`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "pin=4821", redirect: "manual" });
    assert.equal(ok.status, 303);
    const cookie = (ok.headers.get("set-cookie") ?? "").split(";")[0];
    assert.match(cookie, /^kp\w*=/);
    assert.equal((await fetch(`${SITE}/kp/${pub.slug}/`, { headers: { Cookie: cookie } })).status, 200);

    // 5. expired → 410 (published «yesterday» with a 1-day lifetime)
    assert.ok((await K.setKpOptions(lead.id, { pin: null, ttlDays: 1 })).ok);
    assert.ok((await K.publishKp(lead.id, { now: new Date(Date.now() - 2 * 86_400_000) })).ok);
    assert.equal((await fetch(`${SITE}/kp/${pub.slug}/`)).status, 410);

    // 6. unpublish → the folder is removed via FTPS → 404
    assert.ok(await K.unpublishKp(lead.id));
    assert.equal(existsSync(join(HOSTING, "kp", pub.slug)), false);
    assert.equal((await fetch(`${SITE}/kp/${pub.slug}/`)).status, 404);
  } finally {
    srv.close();
    await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "BotOutbox", "LeadCall", "CallAnalysis", "KpPage", "KpEvent", "KpDoc" CASCADE`);
  }
});
