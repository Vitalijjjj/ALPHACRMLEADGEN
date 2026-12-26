// AI-розбір — тест на якість на двох вигаданих розмовах: лендинг для стоматології (uk) і багатомовний сайт для компанії в Польщі (pl).
// Фейковий «бот власника» відповідає через справжній Bot API (POST /api/bot/conversations/<callId>/analysis, Bearer-токен) за схемою.
// Перевіряємо: «Пропозиції AI» показують усе правильно; БЕЗ підтвердження в лід не пишеться нічого і КП не збирається;
// після «Застосувати» поля лягають у правильні колонки, а КП (мовою клієнта) збирається з підтверджених фактів.
// ЛОКАЛЬНА база *_test (TRUNCATE), TEST_DB=1; хостинг КП — тимчасова папка.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const DENTAL_TRANSCRIPT = [
  "Добрий день, це Артур з AlphaDigital, ви залишали заявку на лендинг.",
  "Так, добрий день. У мене стоматологічна клініка «Усмішка» в Києві, на Позняках.",
  "Нам потрібен лендинг під імплантацію: щоб люди записувалися на безкоштовну консультацію.",
  "Зараз записи йдуть лише по телефону, реклама в Google Ads веде на головну, і заявок мало.",
  "Хочемо онлайн-запис, ціни на імпланти, фото лікарів і відгуки пацієнтів.",
  "Бюджет — до п'ятисот євро. Запуститися треба за три тижні, до кінця січня.",
  "Сайт тільки українською. Конкурент — Dental Art, нам подобається їхній сайт.",
  "Домовились: я надсилаю КП завтра до обіду.",
].join(" ");
const DENTAL_BOT = {
  summary: "Стоматологічна клініка «Усмішка» (Київ, Позняки). Потрібен лендинг під імплантацію з онлайн-записом на безкоштовну консультацію. Зараз записи лише телефоном, реклама Google Ads веде на головну — заявок мало. Бюджет до 500 €, запуск за 3 тижні (до кінця січня). Мова — українська. Референс — Dental Art. КП надіслати завтра до обіду.",
  needs: ["онлайн-запис на консультацію", "ціни на імпланти", "фото лікарів", "відгуки пацієнтів"],
  niche: "стоматологія", siteType: "Лендинг",
  pages: [{ name: "Лендинг", blocks: ["Перший екран з офером", "Ціни на імплантацію", "Лікарі", "Відгуки", "Форма запису"] }],
  languages: ["uk"], budget: "до 500 €", deadline: "3 тижні, до кінця січня", competitors: ["Dental Art"],
  nextStep: "Надіслати КП завтра до обіду",
  kpDraft: { problem: "Реклама веде на головну, записів мало", solution: "Окремий лендинг під імплантацію з онлайн-записом", timeline: "3 тижні", price: "від 450 €" },
};

const PL_TRANSCRIPT = [
  "Dzień dobry, tu Artur z AlphaDigital.",
  "Dzień dobry. Mamy firmę logistyczną TransBud w Poznaniu, przewozimy materiały budowlane.",
  "Potrzebujemy nowej strony firmowej w trzech językach: polskim, angielskim i ukraińskim, bo dużo kierowców jest z Ukrainy.",
  "Strony: główna, usługi, flota, kariera z formularzem dla kierowców i kontakt.",
  "Budżet około tysiąca pięciuset euro, start w marcu.",
  "Proszę przesłać ofertę mailem do końca tygodnia.",
].join(" ");
const PL_BOT = {
  summary: "TransBud — firma logistyczna z Poznania (transport materiałów budowlanych). Potrzebna nowa strona firmowa w trzech językach: polski, angielski, ukraiński. Strony: główna, usługi, flota, kariera z formularzem dla kierowców, kontakt. Budżet ok. 1500 €, start w marcu. Oferta do końca tygodnia.",
  needs: ["strona w 3 językach", "rekrutacja kierowców przez formularz", "prezentacja floty"],
  niche: "logistyka", siteType: "Strona firmowa",
  pages: [{ name: "Główna", blocks: ["Hero", "Usługi", "Liczby"] }, { name: "Usługi", blocks: [] }, { name: "Flota", blocks: ["Galeria"] }, { name: "Kariera", blocks: ["Oferty", "Formularz dla kierowców"] }, { name: "Kontakt", blocks: ["Mapa"] }],
  languages: ["pl", "en", "uk"], budget: "ok. 1500 €", deadline: "start w marcu", nextStep: "Wysłać ofertę do końca tygodnia",
  kpDraft: { problem: "Stara strona tylko po polsku", solution: "Wielojęzyczna strona firmowa z działem Kariera", timeline: "4–5 tygodni" },
};

test("AI-розбір: 2 розмови → «Пропозиції AI» → без підтвердження нічого в ліді → «Застосувати» → КП мовою клієнта", { skip }, async () => {
  (process.env as Record<string, string>).NODE_ENV = "test";
  process.env.APP_URL = "https://crm.example.com";
  process.env.KP_PUBLISH_ENABLED = "1"; // the КП switch (off by default) — this test publishes
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const A = await import("@/lib/callAnalysisServer");
  const K = await import("@/lib/kpServer");
  const { ensureVoiceSchema } = await import("@/lib/voiceServer");
  await ensureVoiceSchema(); await A.ensureAnalysisSchema(); await K.ensureKpSchema();
  await (await import("@/lib/botOutboxServer")).ensureOutbox();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "BotOutbox", "LeadCall", "CallAnalysis", "KpPage", "KpEvent" CASCADE`);
  const { setKpPublisher, localPublisher } = await import("@/lib/kpPublisher");
  const root = mkdtempSync(join(tmpdir(), "kp-ai-"));
  setKpPublisher(localPublisher(root));
  const { issueToken } = await import("@/lib/botAuthServer");
  const { token } = await issueToken();
  const { NextRequest } = await import("next/server");
  const route = await import("@/app/api/bot/conversations/[id]/analysis/route");
  const botAnswer = (callId: string, body: unknown, auth = `Bearer ${token}`) => route.POST(
    new NextRequest(`http://crm.test/api/bot/conversations/${callId}/analysis`, { method: "POST", headers: { "content-type": "application/json", authorization: auth }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: callId }) });
  const { fieldText, FIELD_LABEL } = await import("@/lib/callAnalysis");
  const { kpForeignFields } = await import("@/lib/kp");
  const { renderKpHtml } = await import("@/lib/kpDeck");

  try {
    const cases = [
      { name: "Ірина", projectName: "Усмішка", transcript: DENTAL_TRANSCRIPT, lang: "uk", bot: DENTAL_BOT, cf: { page_url: "https://www.alphadigitalua.com/landing" }, amount: null as number | null },
      { name: "Marek", projectName: "TransBud", transcript: PL_TRANSCRIPT, lang: "pl", bot: PL_BOT, cf: { page_url: "https://www.alphadigitalua.com/pl/corporate" }, amount: 1500 },
    ];
    for (const c of cases) {
      const lead = await db.lead.create({ data: { name: c.name, projectName: c.projectName, phone: "380500000000", status: "QUALIFIED", tags: [], usedServices: [], customFields: c.cf, ...(c.amount ? { amount: c.amount, currency: "EUR" } : {}) } });
      const callId = `call_${(c.lang === "uk" ? "a" : "b").repeat(24)}`;
      await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","source","status","segments","text","language","durationSec") VALUES (${callId}, ${lead.id}, 'record', 'done', '[]'::jsonb, ${c.transcript}, ${c.lang}, 300)`;
      const before = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });

      // the bot: a wrong token → 401; garbage → 400 and nothing saved; the real answer → 200
      assert.equal((await botAnswer(callId, c.bot, "Bearer crm_wrong")).status, 401, `${c.name}: wrong token`);
      assert.equal((await botAnswer(callId, { foo: 1 })).status, 400, `${c.name}: not the schema`);
      assert.equal((await A.listAnalyses(lead.id)).length, 0);
      const ok = await botAnswer(callId, { ...c.bot, unknownKey: "ignored", pages: c.bot.pages });
      assert.equal(ok.status, 200, `${c.name}: answer accepted`);

      // «Пропозиції AI»: every field of the answer, as the owner sees it
      const [an] = await A.listAnalyses(lead.id);
      assert.deepEqual(Object.keys(an.data).sort(), Object.keys(c.bot).sort(), `${c.name}: all fields, the unknown key dropped`);
      assert.equal(fieldText("pages", an.data.pages), c.bot.pages.map((p) => (p.blocks.length ? `${p.name}: ${p.blocks.join(", ")}` : p.name)).join("\n"));
      assert.equal(fieldText("languages", an.data.languages), c.bot.languages.join("\n"));
      assert.ok(fieldText("kpDraft", an.data.kpDraft).startsWith("Проблема: "));
      assert.equal(FIELD_LABEL.siteType, "Тип сайту");

      // WITHOUT confirmation: the lead is exactly as it was, no task, the КП is not built
      const same = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
      for (const k of ["niche", "service", "siteStructure", "languages", "budget", "projectDeadline", "amount", "customFields"] as const) assert.deepEqual(same[k], before[k], `${c.name}: ${k} untouched without «Застосувати»`);
      assert.equal(await db.task.count({ where: { leadId: lead.id } }), 0, "no task without confirmation");
      const blocked = await K.publishKp(lead.id);
      assert.ok(!blocked.ok && "missing" in blocked && blocked.missing!.includes("хоча б одне підтверджене поле з AI-розбору розмови"), `${c.name}: КП needs a confirmed field`);

      // the owner applies the fields; one is rejected; the deadline is edited
      for (const f of ["summary", "needs", "niche", "siteType", "pages", "languages", "kpDraft", "nextStep"]) assert.equal((await A.decide(an.id, f, "apply", undefined, "owner")).status, 200, f);
      await A.decide(an.id, "budget", "reject", undefined, "owner");
      await A.decide(an.id, "deadline", "apply", c.lang === "uk" ? "3 тижні" : "4–5 tygodni", "owner");
      const after = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
      assert.equal(after.niche, c.bot.niche);
      assert.equal(after.service, c.bot.siteType);
      assert.equal(after.languages, c.bot.languages.join(", "));
      assert.equal(after.hasExtraLang, c.bot.languages.length > 1);
      assert.equal(after.budget, before.budget, "a rejected field is not written");
      assert.equal(after.projectDeadline, c.lang === "uk" ? "3 тижні" : "4–5 tygodni", "the edited value, not the bot's");
      assert.ok(after.siteStructure?.includes(c.bot.pages[0].name));
      assert.equal((await db.task.findFirstOrThrow({ where: { leadId: lead.id } })).title, c.bot.nextStep, "«Наступний крок» → a task");

      // the КП: language of the client's site page, facts from the confirmed fields only
      const pub = await K.publishKp(lead.id);
      assert.ok(pub.ok, `${c.name}: КП published`);
      const { unguard } = await import("@/lib/kpPublisher");
      const html = unguard(readFileSync(join(root, "kp", (pub as { slug: string }).slug, "page.php"), "utf8"));
      assert.match(html, new RegExp(`<html lang="${c.lang}">`));
      assert.ok(html.includes(c.projectName), "the company in the title");
      for (const n of c.bot.needs) assert.ok(html.includes(n) || html.includes(n.charAt(0).toLocaleUpperCase("uk") + n.slice(1)), `need «${n}»`);
      for (const p of c.bot.pages) assert.ok(html.includes(p.name), `page «${p.name}»`);
      assert.ok(html.includes(c.lang === "uk" ? ">Ідея<" : ">Pomysł<"), "the «Ідея» slide (КП v2)");
      if (c.lang === "uk") {
        assert.ok(html.includes("від 450 €"), "no amount in the lead → the confirmed «від …» of the КП draft");
        assert.ok(html.includes("Мови: Українська"), "the confirmed site language");
      } else {
        assert.ok(html.includes("1500 €") || html.includes("1 500 €") || html.includes("1\u00a0500 €"), "the lead's amount, Polish number format");
        assert.ok(html.includes("Języki: PL · EN · UA"), "site languages");
      }
      assert.ok(!html.includes(c.bot.budget), "the rejected budget is not in the КП (nor via the internal summary)");
      assert.ok(!html.includes(c.bot.summary), "the internal call summary is not shown to the client when the КП draft has a «problem»");
      assert.ok(html.includes(c.bot.kpDraft.problem), "«Ідея» = the client-facing problem of the КП draft");
      assert.ok(!html.includes("crm.example.com") && !html.includes(lead.id), "no CRM address / lead id in the page");
      const input = (await K.kpInput(lead.id, "x"))!.input;
      assert.deepEqual(kpForeignFields(input), [], `${c.name}: the facts are in the КП language — no warning`);
      // without a «problem» in the draft the confirmed summary is the fallback for the «Ідея» paragraph
      const noDraft = { ...input, facts: { ...input.facts, kpDraft: undefined } };
      assert.ok(renderKpHtml(noDraft).includes(c.bot.summary), "fallback: the confirmed summary");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
