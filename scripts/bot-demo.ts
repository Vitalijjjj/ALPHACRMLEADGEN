// Demo entities for testing the AI bot: one lead «ДЕМО · бот» and one task «ДЕМО: задача бота» that are safe to change.
// DRY RUN BY DEFAULT. Marked with customFields.botDemo = "1" (lead) and the title prefix «ДЕМО:» (task) — only these are ever removed.
//   npx tsx --tsconfig tsconfig.json scripts/bot-demo.ts                    # dry run: what exists / would be created
//   npx tsx --tsconfig tsconfig.json scripts/bot-demo.ts --apply            # create (once; prints the lead #N and the task code)
//   npx tsx --tsconfig tsconfig.json scripts/bot-demo.ts --remove [--apply] # remove the demo lead (its tasks and history go with it)
import { db, ensureSchema } from "@/lib/db";

const DEMO = { botDemo: "1" };

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  await ensureSchema();
  const existing = await db.lead.findMany({ where: { customFields: { path: ["botDemo"], equals: "1" } }, select: { id: true, number: true, tasks: { select: { id: true, title: true } } } });
  if (args.includes("--remove")) {
    console.log(`${apply ? "REMOVE" : "DRY RUN (nothing removed)"} · demo leads: ${existing.map((l) => `#${l.number}`).join(", ") || "none"}`);
    if (!apply) return;
    for (const l of existing) {
      await db.task.deleteMany({ where: { leadId: l.id, title: { startsWith: "ДЕМО:" } } });
      await db.lead.delete({ where: { id: l.id } });
    }
    console.log(`removed ${existing.length}`);
    return;
  }
  if (existing.length) { const l = existing[0]; console.log(`already there: lead #${l.number}, tasks ${l.tasks.map((t) => `T-${t.id}`).join(", ")}`); return; }
  console.log(`${apply ? "APPLY" : "DRY RUN (nothing written)"} · would create lead «ДЕМО · бот» (+380 99 000 00 00) and task «ДЕМО: задача бота» for tomorrow 12:00`);
  if (!apply) return;
  const lead = await db.lead.create({ data: { name: "ДЕМО · бот", phone: "+380990000000", status: "NEW_LEAD", tags: [], usedServices: [], source: "Тест", customFields: DEMO } });
  const tomorrow = new Date(Date.now() + 86_400_000); tomorrow.setUTCHours(11, 0, 0, 0);
  const task = await db.task.create({ data: { title: "ДЕМО: задача бота", deadline: tomorrow, leadId: lead.id } });
  console.log(`created: lead #${lead.number} (ref "${lead.number}"), task T-${task.id}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
