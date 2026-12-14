// «Час заявки» for old leads. DRY RUN BY DEFAULT (read-only transaction, prints the plan); --apply writes.
//   npx tsx --tsconfig tsconfig.json scripts/backfill-submitted-at.ts [--b <csv>] [--apply]
// Source A: the lead's own customFields (lead_date + lead_time in Kyiv, else created_time). Source B: a CSV «id CRM,дата,час,…»
// (id CRM = lead number, Kyiv wall time, summer / winter time per row). Only leads with an empty submittedAt; A wins over B.
// Conflicts (not written, listed): B number not found; A and B differ > 5 min; the moment > 1 day after createdAt or > 30 days before it.
// Prints lead numbers and times only — no names, phones or e-mails. Idempotent.
import { readFileSync } from "fs";
import { parseBCsv } from "@/lib/submittedAt";
import { runSubmittedAtBackfill } from "@/lib/submittedAtBackfill";
import { db } from "@/lib/db";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const bi = args.indexOf("--b");
  const b = bi >= 0 && args[bi + 1] ? parseBCsv(readFileSync(args[bi + 1].replace(/^~/, process.env.HOME ?? "~"), "utf8")) : [];
  const r = await runSubmittedAtBackfill(b, { apply });
  console.log(`${apply ? "APPLY" : "DRY RUN (nothing written)"} · leads ${r.total} · B rows ${b.length}`);
  console.log(`to set: ${r.set.length} (A ${r.bySource.A}, B ${r.bySource.B}) · already filled: ${r.skipFilled} · no source: ${r.noSource}${apply ? ` · written: ${r.applied}` : ""}`);
  const kinds = new Map<string, number>();
  for (const c of r.conflicts) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1);
  console.log(`conflicts: ${r.conflicts.length}${[...kinds].map(([k, n]) => ` · ${k} ${n}`).join("")}`);
  for (const c of r.conflicts) console.log("  ", JSON.stringify(c));
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
