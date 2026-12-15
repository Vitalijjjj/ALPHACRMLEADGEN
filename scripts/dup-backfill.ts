// Old duplicates. REPORT BY DEFAULT (read-only transaction): groups of the same person (phone / e-mail) inside one funnel —
// lead numbers and stages only, never names, phones or e-mails. --apply adds relations only (by = backfill); nothing is deleted.
// Idempotent: a second --apply adds nothing.  Do NOT run against production without the owner's decision.
//   npx tsx --tsconfig tsconfig.json scripts/dup-backfill.ts [--apply]
import { runDupBackfill } from "@/lib/dupBackfillServer";
import { db } from "@/lib/db";

const KIND: Record<string, string> = { repeat_sale: "повторний продаж", after_loss: "після програшу", duplicate: "дубль" };

async function main() {
  const apply = process.argv.includes("--apply");
  const r = await runDupBackfill({ apply });
  console.log(`${apply ? "APPLY" : "REPORT (read only, nothing written)"} · leads with a contact ${r.leads} · groups ${r.groups.length} · relations to add ${r.planned}${apply ? ` · added ${r.inserted}` : ""}`);
  for (const g of r.groups) {
    console.log(`  #${g.leads.map((l) => `${l.number} (${l.stage})`).join(", #")}`);
    for (const e of g.edges) console.log(`      #${e.from} → #${e.to}: ${KIND[e.kind]}`);
    if (g.skipped) console.log(`      already linked: ${g.skipped}`);
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
