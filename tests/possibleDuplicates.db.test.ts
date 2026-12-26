// «Можливі дублі» end to end на ЛОКАЛЬНІЙ тестовій базі (_test; TRUNCATE): групи, «Об'єднати» (перенос усього, конфлікти
// «один рядок на лід», зв'язки, журнал змін), права, застаріла сторінка, «Це різні люди». Мережі немає.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("можливі дублі: групи, об'єднання з переносом усього, права, 409, «Це різні люди»", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await (await import("@/lib/messenger/schema")).ensureChatSchema();
  await (await import("@/lib/voiceServer")).ensureVoiceSchema();
  await (await import("@/lib/kpServer")).ensureKpSchema();
  await (await import("@/lib/duplicatesSchema")).ensureDuplicatesSchema();
  const { ensureAudit } = await import("@/lib/auditLogServer");
  await ensureAudit();
  const { ensureDupDismissSchema, ensureMergeArchive, purgeMerges } = await import("@/lib/possibleDuplicatesServer");
  await ensureDupDismissSchema();
  await ensureMergeArchive();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "Transaction", "PaymentStage", "Task", "ChatMessage", "ChatAccount", "AuditLog", "LeadDupDismiss", "LeadMerge" CASCADE`);
  const { getCrmSettings } = await import("@/lib/crmSettingsServer");
  const settings = await getCrmSettings();
  const F = settings.funnels[0].id;
  const { setAccessForTests } = await import("@/lib/accessServer");
  const base = { email: "x@example.com", roleId: "r", roleName: "Роль", pages: [], notify: [] as never[] };
  type Who = "owner" | "stranger" | "editor" | null;
  let who: Who = "owner";
  setAccessForTests(() => who === "owner" ? { ...base, owner: true, userId: "owner", name: "Артур", funnels: {} }
    : who === "stranger" ? { ...base, owner: false, userId: "u_s", name: "Чужий", funnels: {} }
    : who === "editor" ? { ...base, owner: false, userId: "u_e", name: "Менеджер", funnels: { [F]: { view: true, create: false, edit: true, delete: false } } } : null);
  const { NextRequest } = await import("next/server");
  const list = await import("@/app/api/leads/possible-duplicates/route");
  const merge = await import("@/app/api/leads/possible-duplicates/merge/route");
  const dismiss = await import("@/app/api/leads/possible-duplicates/dismiss/route");
  const undo = await import("@/app/api/leads/possible-duplicates/undo/route");
  const post = async (mod: { POST: (r: InstanceType<typeof NextRequest>) => Promise<Response | undefined> }, body: unknown): Promise<Response> =>
    (await mod.POST(new NextRequest("http://crm.test/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })))!;
  const groups = async () => (await (await list.GET())!.json()).groups as { key: string; suggested: string; leads: { id: string; payments: number; messages: number; calls: number; canMerge: boolean }[] }[];

  const mk = (o: Record<string, unknown>) => db.lead.create({ data: { name: "Лід", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {}, ...o } as never });
  const A = await mk({ name: "Олена (сайт)", phone: "+380501112233", email: "olena@x.ua", tags: ["сайт"] });
  const B = await mk({ name: "Олена (Telegram)", phone: "050 111 22 33, +48512345678", telegram: "@olena_kv", niche: "квіти", comment: "писала в TG" });
  const C = await mk({ name: "Олена 2", telegram: "t.me/Olena_KV" });
  const D = await mk({ name: "Ігор", phone: "+380671234567" });
  const E = await mk({ name: "Ігор інший", phone: "067 123 45 67" });
  const X = await mk({ name: "Самотній", phone: "+380931111111", sourceLeadId: B.id, links: [C.id] });

  // ── усе, що належить B і C ──
  await db.activity.create({ data: { leadId: B.id, type: "NOTE", content: "нотатка B" } });
  const deal = await db.deal.create({ data: { leadId: B.id, company: "Квіти" } });
  await db.task.create({ data: { leadId: C.id, title: "Передзвонити" } });
  await db.transaction.create({ data: { leadId: B.id, date: new Date(), kind: "income", amount: 300, amountUah: 13000, accountId: "acc" } });
  await db.paymentStage.create({ data: { leadId: B.id, amount: 300 } });
  const tg = await db.chatAccount.create({ data: { channel: "telegram", title: "TG", phone: "+380500000001", status: "ready" } });
  await db.chatMessage.createMany({ data: [1, 2, 3].map((i) => ({ accountId: tg.id, channel: "telegram", peer: "77", direction: "in", text: `m${i}`, status: "sent", dealId: C.id, externalId: `x${i}` })) });
  await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","status") VALUES (${randomUUID()}, ${B.id}, 'done')`;
  // КП є і в A, і в B: лишається КП основного; подія КП B переходить
  await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status") VALUES (${A.id}, 'kp-a', 'published'), (${B.id}, 'kp-b', 'blocked')`;
  await db.$executeRaw`INSERT INTO "KpEvent" ("id","slug","leadId","kind") VALUES (${randomUUID()}, 'kp-b', ${B.id}, 'open')`;
  await db.$executeRaw`INSERT INTO "KpDoc" ("leadId","doc") VALUES (${C.id}, '{}'::jsonb)`.catch(async () => db.$executeRaw`INSERT INTO "KpDoc" ("leadId") VALUES (${C.id})`);
  // зв'язки: B→A всередині групи (зникає), C→D назовні (переходить до основного)
  await db.$executeRaw`INSERT INTO "LeadRelation" ("id","leadId","mainId","kind") VALUES (${randomUUID()}, ${B.id}, ${A.id}, 'duplicate'), (${randomUUID()}, ${C.id}, ${D.id}, 'related')`;
  await db.$executeRaw`INSERT INTO "AuditLog" ("id","actor","entity","entityId","leadId","action","summary") VALUES (${randomUUID()}, 'Хтось', 'lead', ${B.id}, ${B.id}, 'update', 'стара правка B')`;

  // ── доступ ──
  who = null;
  assert.equal((await list.GET())!.status, 401);
  assert.equal((await post(merge, { mainId: A.id, ids: [A.id, B.id, C.id], confirm: true })).status, 401);
  who = "stranger";
  assert.deepEqual(await groups(), [], "чужий не бачить чужих лідів");
  assert.equal((await post(merge, { mainId: A.id, ids: [A.id, B.id, C.id], confirm: true })).status, 403);
  assert.equal((await post(dismiss, { ids: [D.id, E.id] })).status, 403);
  who = "editor";
  const eg = await groups();
  assert.ok(eg.length === 2 && eg.every((g) => g.leads.every((l) => !l.canMerge)), "без права видаляти — бачить, але не об'єднує");
  assert.equal((await post(merge, { mainId: A.id, ids: [A.id, B.id, C.id], confirm: true })).status, 403);

  // ── групи (власник) ──
  who = "owner";
  const g = await groups();
  assert.equal(g.length, 2);
  const olena = g.find((x) => x.leads.some((l) => l.id === A.id))!;
  assert.deepEqual(olena.leads.map((l) => l.id).sort(), [A.id, B.id, C.id].sort(), "A–B за номером, B–C за ніком → одна група");
  assert.equal(olena.suggested, B.id, "основним пропонується лід з оплатою");
  assert.equal(olena.leads.find((l) => l.id === C.id)!.messages, 3);

  // ── захисти: без підтвердження, основний не з групи, застаріла група ──
  assert.equal((await post(merge, { mainId: A.id, ids: [A.id, B.id, C.id] })).status, 400, "без confirm нічого");
  assert.equal((await post(merge, { mainId: D.id, ids: [A.id, B.id], confirm: true })).status, 400);
  assert.equal((await post(merge, { mainId: A.id, ids: [A.id, B.id], confirm: true })).status, 409, "C теж у групі — сторінка застаріла");
  assert.equal((await post(merge, { mainId: A.id, ids: [A.id, D.id], confirm: true })).status, 409, "не група");
  assert.equal(await db.lead.count(), 6, "нічого не змінилось");

  // ── об'єднання в A ──
  const r = await post(merge, { mainId: A.id, ids: [A.id, B.id, C.id], confirm: true });
  assert.equal(r.status, 200, await r.clone().text());
  const res = await r.json();
  assert.equal(res.removed, 2);
  assert.deepEqual(res.kept, ["KpPage"], "КП основного лишилось, КП B — ні");
  assert.equal(await db.lead.count({ where: { id: { in: [B.id, C.id] } } }), 0);
  const a = await db.lead.findUniqueOrThrow({ where: { id: A.id } });
  assert.equal(a.phone, "+380501112233, +48512345678");
  assert.equal(a.email, "olena@x.ua");
  assert.equal(a.telegram, "@olena_kv");
  assert.equal(a.niche, "квіти");
  assert.ok(a.comment?.includes("писала в TG"));
  const n = async (sql: TemplateStringsArray, ...v: unknown[]) => Number((await db.$queryRaw<{ n: bigint }[]>(sql, ...v))[0].n);
  assert.equal(await db.activity.count({ where: { leadId: A.id, content: "нотатка B" } }), 1);
  assert.equal(await db.activity.count({ where: { leadId: A.id, content: { startsWith: "Об'єднано з" } } }), 1);
  assert.equal((await db.deal.findUniqueOrThrow({ where: { id: deal.id } })).leadId, A.id);
  assert.equal(await db.task.count({ where: { leadId: A.id } }), 1);
  assert.equal(await db.transaction.count({ where: { leadId: A.id } }), 1);
  assert.equal(await db.paymentStage.count({ where: { leadId: A.id } }), 1);
  assert.equal(await db.chatMessage.count({ where: { dealId: A.id } }), 3);
  assert.equal(await n`SELECT count(*) AS n FROM "LeadCall" WHERE "leadId" = ${A.id}`, 1);
  assert.equal(await n`SELECT count(*) AS n FROM "KpEvent" WHERE "leadId" = ${A.id}`, 1);
  assert.equal((await db.$queryRaw<{ slug: string }[]>`SELECT "slug" FROM "KpPage" WHERE "leadId" = ${A.id}`)[0].slug, "kp-a");
  assert.equal(await n`SELECT count(*) AS n FROM "KpDoc" WHERE "leadId" = ${A.id}`, 1, "редагування КП C перейшло (в A його не було)");
  assert.equal(await n`SELECT count(*) AS n FROM "LeadRelation" WHERE "leadId" = ${A.id} AND "mainId" = ${D.id}`, 1, "зовнішній зв'язок перейшов");
  assert.equal(await n`SELECT count(*) AS n FROM "LeadRelation" WHERE "leadId" = "mainId"`, 0);
  const x = await db.lead.findUniqueOrThrow({ where: { id: X.id } });
  assert.equal(x.sourceLeadId, A.id);
  assert.deepEqual(x.links, [A.id]);
  const log = await db.$queryRaw<{ action: string; summary: string; changes: { label: string }[] }[]>`SELECT "action","summary","changes" FROM "AuditLog" WHERE "leadId" = ${A.id} ORDER BY "at"`;
  assert.ok(log.some((l) => l.summary === "стара правка B"), "журнал злитого ліда тепер в основного");
  const m = log.find((l) => l.action === "merge")!;
  assert.match(m.summary, new RegExp(`→ #${a.number}`));
  assert.ok(m.changes.some((c) => c.label === `Лід #${B.number}`) && m.changes.some((c) => c.label === `Лід #${C.number}`));

  // ── «Це різні люди» ──
  assert.equal((await groups()).length, 1);
  assert.equal((await post(dismiss, { ids: [D.id, E.id] })).status, 200);
  assert.equal((await post(dismiss, { ids: [D.id, E.id] })).status, 200, "повторно — без помилки");
  assert.deepEqual(await groups(), [], "відхилена група не показується");
  assert.equal(await db.lead.count({ where: { id: { in: [D.id, E.id] } } }), 2, "ліди не змінились");
  const F2 = await mk({ name: "Ігор третій", phone: "+380 67 123 45 67" });
  assert.deepEqual((await groups())[0]?.leads.map((l) => l.id).sort(), [D.id, E.id, F2.id].sort(), "новий лід з тим самим номером → група знову видна");

  // ── «Скасувати об'єднання» (архів 30 днів) ──
  const listed = (await (await list.GET())!.json()).merged as { id: string; numbers: number[]; mainNumber: number }[];
  assert.equal(listed.length, 1);
  assert.deepEqual([...listed[0].numbers].sort(), [B.number, C.number].sort());
  assert.equal(res.mergeId, listed[0].id);
  who = "stranger";
  assert.equal((await post(undo, { id: res.mergeId })).status, 403);
  who = "owner";
  await db.lead.update({ where: { id: A.id }, data: { niche: "квіти й декор" } }); // поле, змінене після об'єднання, не відкочується
  const u = await post(undo, { id: res.mergeId });
  assert.equal(u.status, 200, await u.clone().text());
  const b2 = await db.lead.findUniqueOrThrow({ where: { id: B.id } }), c2 = await db.lead.findUniqueOrThrow({ where: { id: C.id } });
  assert.equal(b2.number, B.number); assert.equal(b2.phone, B.phone); assert.deepEqual(c2.tags, C.tags); assert.equal(c2.telegram, C.telegram);
  assert.equal((await db.deal.findUniqueOrThrow({ where: { id: deal.id } })).leadId, B.id);
  assert.equal(await db.transaction.count({ where: { leadId: B.id } }), 1);
  assert.equal(await db.paymentStage.count({ where: { leadId: B.id } }), 1);
  assert.equal(await db.task.count({ where: { leadId: C.id } }), 1);
  assert.equal(await db.chatMessage.count({ where: { dealId: C.id } }), 3);
  assert.equal(await db.activity.count({ where: { leadId: B.id, content: "нотатка B" } }), 1);
  assert.equal(await db.activity.count({ where: { content: { startsWith: "Об'єднано з" } } }), 0, "нотатку про об'єднання прибрано");
  assert.equal(await n`SELECT count(*) AS n FROM "LeadCall" WHERE "leadId" = ${B.id}`, 1);
  assert.equal(await n`SELECT count(*) AS n FROM "KpEvent" WHERE "leadId" = ${B.id}`, 1);
  assert.equal((await db.$queryRaw<{ slug: string }[]>`SELECT "slug" FROM "KpPage" WHERE "leadId" = ${B.id}`)[0]?.slug, "kp-b", "КП B, що лишалось у знімку, повернулось");
  assert.equal((await db.$queryRaw<{ slug: string }[]>`SELECT "slug" FROM "KpPage" WHERE "leadId" = ${A.id}`)[0]?.slug, "kp-a");
  assert.equal(await n`SELECT count(*) AS n FROM "KpDoc" WHERE "leadId" = ${C.id}`, 1);
  assert.equal(await n`SELECT count(*) AS n FROM "LeadRelation" WHERE "leadId" = ${B.id} AND "mainId" = ${A.id}`, 1, "зв'язок усередині групи повернувся");
  assert.equal(await n`SELECT count(*) AS n FROM "LeadRelation" WHERE "leadId" = ${C.id} AND "mainId" = ${D.id}`, 1);
  assert.equal(await n`SELECT count(*) AS n FROM "AuditLog" WHERE "leadId" = ${B.id} AND "summary" = 'стара правка B'`, 1);
  const x2 = await db.lead.findUniqueOrThrow({ where: { id: X.id } });
  assert.equal(x2.sourceLeadId, B.id); assert.deepEqual(x2.links, [C.id]);
  const a2 = await db.lead.findUniqueOrThrow({ where: { id: A.id } });
  assert.equal(a2.phone, "+380501112233");
  assert.equal(a2.telegram, null); assert.equal(a2.niche, "квіти й декор", "змінене після об'єднання лишається");
  assert.equal((await post(undo, { id: res.mergeId })).status, 409, "вдруге — ні");
  assert.ok(((await (await list.GET())!.json()).groups as unknown[]).length >= 1, "група знову видна");

  // ── 30 днів: після строку скасувати не можна, нічна задача видаляє архів ──
  const r2 = await post(merge, { mainId: A.id, ids: [A.id, B.id, C.id], confirm: true });
  assert.equal(r2.status, 200);
  const id2 = (await r2.json()).mergeId as string;
  await db.$executeRaw`UPDATE "LeadMerge" SET "purgeAt" = now() - interval '1 minute' WHERE "id" = ${id2}`;
  assert.equal((await post(undo, { id: id2 })).status, 410);
  assert.ok(!((await (await list.GET())!.json()).merged as { id: string }[]).some((m) => m.id === id2), "прострочене не показується");
  assert.equal(await purgeMerges(), 1, "прострочене — видалено остаточно");
  assert.equal(await n`SELECT count(*) AS n FROM "LeadMerge"`, 1, "скасоване (ще в межах 30 днів) лишається до свого строку");
  assert.equal(await db.lead.count({ where: { id: { in: [B.id, C.id] } } }), 0);
  setAccessForTests(null);
});
