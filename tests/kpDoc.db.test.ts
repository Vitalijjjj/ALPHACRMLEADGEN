// КП v2 на ЛОКАЛЬНІЙ тестовій базі (_test; TRUNCATE): правка власника зберігається в KpDoc і не перетирається новим AI-розбором;
// редактор і прев'ю працюють без KP_PUBLISH_ENABLED (публікація — окремим етапом).
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("КП-редактор: правка в базі, новий розбір її не перетирає («є новіша AI-версія»), без вимикача публікації", { skip }, async () => {
  delete process.env.KP_PUBLISH_ENABLED;
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const K = await import("@/lib/kpServer");
  const A = await import("@/lib/callAnalysisServer");
  await K.ensureKpSchema();
  K.setNbuRate({ eur: 47.9354, date: "28.12.2026" });
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "LeadCall", "CallAnalysis", "KpPage", "KpEvent", "KpDoc" CASCADE`);
  try {
    const lead = await db.lead.create({ data: { name: "Ірина", projectName: "Усмішка", amount: 450, currency: "EUR", service: "Лендинг", projectDeadline: "3 тижні", status: "QUALIFIED", tags: [], usedServices: [] } });
    const analyse = async (callId: string, concept: string) => {
      await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","status","segments","text","language") VALUES (${callId}, ${lead.id}, 'done', '[]'::jsonb, '', 'uk')`;
      const an = await A.saveAnalysis(callId, { pages: [{ name: "Лендинг", blocks: ["Перший екран", "Лікарі", "Відгуки"] }], kpDraft: { concept, problem: "Записів мало" } });
      assert.equal(an.status, 200);
      if (an.status === 200) for (const f of ["pages", "kpDraft"]) assert.equal((await A.decide(an.id, f, "apply", undefined, "owner")).status, 200);
    };
    await analyse("call_00000000000000000000000a", "Довіра до лікаря");
    let ed = await K.kpEditor(lead.id);
    assert.ok(ed && ed.slides.some((s) => s.id === "idea" && !s.edited));
    assert.equal((await K.editKp(lead.id, { op: "set", id: "idea", f: "title", v: "Мій заголовок" })).ok, true);
    assert.equal((await K.editKp(lead.id, { op: "toggle", id: "leads", on: false })).ok, true);
    assert.equal((await K.editKp(lead.id, { op: "set", id: "idea", f: "constructor", v: "x" })).ok, false, "unknown field refused");
    // a new analysis with another concept
    await analyse("call_00000000000000000000000b", "Новий AI-заголовок");
    ed = await K.kpEditor(lead.id);
    const idea = ed!.slides.find((s) => s.id === "idea")!;
    assert.equal(idea.edited, true);
    assert.equal(idea.aiNew, true, "«Оновити з нової розмови?»");
    const r = await K.kpHtml(lead.id, "preview");
    assert.ok(r!.html.includes("Мій заголовок") && !r!.html.includes("Новий AI-заголовок"), "the owner's edit stays");
    assert.ok(!r!.html.includes('data-key="leads"'), "a switched-off slide is not in the page");
    assert.ok(!r!.html.includes(lead.id), "no lead id in the page");
    assert.match((await K.kpHtml(lead.id, "print"))!.html, /print\(\)/, "«Скачати PDF» = the print view");
    // accept the AI version for that slide
    assert.equal((await K.editKp(lead.id, { op: "acceptAi", id: "idea" })).ok, true);
    assert.ok((await K.kpHtml(lead.id, "preview"))!.html.replace(/<\/?mark>/g, "").includes("Новий AI-заголовок"));
    // the editor works with the publish switch off; publishing itself stays off
    assert.equal((await K.publishKp(lead.id)).ok, false);
    assert.equal(await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "KpPage"`.then((x) => Number(x[0].n)), 0);
  } finally {
    K.setNbuRate(undefined);
    await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "LeadCall", "CallAnalysis", "KpPage", "KpEvent", "KpDoc" CASCADE`);
  }
});
