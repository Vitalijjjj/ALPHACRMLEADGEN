/* eslint-disable @typescript-eslint/no-explicit-any -- a test helper: it receives the db client and the intake functions of either the old or the new code */
// A fixed series of requests through the webhook logic, recorded as plain data. Run against the OLD code it produced
// tests/fixtures/intake-switch-off-golden.json; the switch-OFF test runs it against the new code and demands the same data.
// Needs a LOCAL throwaway database (the caller guards that). Telegram is captured (fetch is replaced), nothing leaves the machine.
type AnyDb = { [k: string]: any };
type Intake = (x: any, via: "webhook" | "sheet") => Promise<any>;

export type Step = { name: string; ok: boolean; created?: boolean; reason?: string; error?: string; newLeads: number; newNotes: number; sent: string[]; lead?: Record<string, unknown> };

export async function runIntakeScenario(db: AnyDb, intakeLead: Intake, parseIntake: (b: Record<string, unknown>) => any): Promise<Step[]> {
  const sent: string[] = [];
  const realFetch = globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN = "test-token"; process.env.TELEGRAM_CHAT_ID = "1";
  globalThis.fetch = (async (_u: unknown, init: { body: string }) => { sent.push(JSON.parse(init.body).text); return new Response("{}", { status: 200 }); }) as typeof fetch;
  const steps: Step[] = [];
  const counts = async () => ({ leads: await db.lead.count(), notes: await db.activity.count({ where: { type: "NOTE" } }) });
  const norm = (t: string) => t.replace(/#\d+/g, "#N");
  const run = async (name: string, body: Record<string, unknown>) => {
    sent.length = 0;
    const b = await counts();
    const r = await intakeLead(parseIntake(body), "webhook");
    const a = await counts();
    const step: Step = { name, ok: !!r.ok, newLeads: a.leads - b.leads, newNotes: a.notes - b.notes, sent: sent.map(norm) };
    if (r.ok) {
      step.created = r.created; if (r.reason) step.reason = r.reason;
      const l = await db.lead.findUnique({ where: { id: r.id } });
      step.lead = { source: l.source, sourceDetail: l.sourceDetail, status: l.status, phone: !!l.phone, email: !!l.email, cfKeys: Object.keys(l.customFields ?? {}).sort() };
    } else step.error = r.error;
    steps.push(step);
    return r;
  };
  try {
    const first = await run("first request", { name: "Тест А", phone: "0990000001", source: "Таргет", utm_campaign: "Кампанія-1" });
    await run("same phone, other format (within 30 days)", { name: "Тест А", phone: "+380 99 000 00 01", source: "Таргет", utm_campaign: "Кампанія-2", budget: "350€" });
    await run("e-mail only", { name: "Тест Б", email: "Test4@Example.com", source: "Контекст", gclid: "G0" });
    await run("same e-mail again (the old logic has no e-mail match)", { name: "Тест Б", email: "test4@example.com", source: "Контекст" });
    await db.lead.update({ where: { id: first.id }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
    await run("same phone, first lead 40 days old (the old limit is 30)", { name: "Тест А", phone: "0990000001", source: "Таргет" });
    await run("site request", { name: "Тест В", phone: "0501112233", source: "Контекст", site_lead_id: "S-1", gclid: "G1" });
    await run("same site request again", { name: "Тест В", phone: "0501112233", source: "Контекст", site_lead_id: "S-1", gclid: "G1" });
    const hand = await db.lead.create({ data: { name: "Вручну", phone: "0671112233", source: "Таргет", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
    void hand;
    await run("Facebook request for a lead typed in by hand", { name: "Вручну", phone: "0671112233", source: "Таргет", meta_lead_id: "123456789012" });
    await run("name only", { name: "Лише ім'я" });
    await run("nothing at all", {});
    return steps;
  } finally {
    globalThis.fetch = realFetch;
  }
}
