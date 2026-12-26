// Вимикач КП (KP_PUBLISH_ENABLED) на ЛОКАЛЬНІЙ тестовій базі (_test; TRUNCATE): без нього стадія «Комерційна пропозиція» нічого не публікує.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("KP_PUBLISH_ENABLED не задано: стадія КП нічого не публікує (ні сторінки, ні нотатки, ні push); ручна публікація теж вимкнена; з вимикачем — як раніше", { skip }, async () => {
  delete process.env.KP_PUBLISH_ENABLED;
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const K = await import("@/lib/kpServer");
  const { setKpPublisher, localPublisher } = await import("@/lib/kpPublisher");
  await K.ensureKpSchema();
  const { ensureOutbox } = await import("@/lib/botOutboxServer");
  await ensureOutbox();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "BotOutbox", "KpPage", "KpEvent" CASCADE`);
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });
  const root = mkdtempSync(join(tmpdir(), "kp-off-"));
  setKpPublisher(localPublisher(root));
  try {
    const lead = await db.lead.create({ data: { name: "Олена", phone: "380991112233", status: "QUALIFIED", tags: [], usedServices: [], customFields: {} } });
    assert.equal(K.kpPublishEnabled(), false);
    assert.equal(await K.afterKpStage({ id: lead.id, status: "PROPOSAL" }), null, "stage КП → nothing");
    const manual = await K.publishKp(lead.id, { reason: "manual" });
    assert.ok(!manual.ok && "off" in manual && manual.off);
    assert.equal(await K.getKp(lead.id), null, "no KpPage row");
    assert.equal(await db.activity.count({ where: { leadId: lead.id } }), 0, "no «КП не створено» note");
    assert.equal(Number((await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "BotOutbox"`)[0].n), 0, "no kp.blocked push");
    assert.equal(existsSync(join(root, "kp")), false, "nothing on the hosting");

    // switched on → the same stage publishes as before (the full flow is in kp.db.test.ts)
    process.env.KP_PUBLISH_ENABLED = "1";
    const r = await K.afterKpStage({ id: lead.id, status: "PROPOSAL" });
    assert.ok(r && !r.ok && "missing" in r, "with the switch the stage runs again (blocked: data missing)");
  } finally {
    setKpPublisher(null);
    delete process.env.KP_PUBLISH_ENABLED;
  }
});
