// «Коментар» → the comment feed (night 17.12, block 7). DRY RUN BY DEFAULT: prints the plan, writes nothing.
//   npx tsx --tsconfig tsconfig.json scripts/comment-to-feed.ts                 # dry run
//   npx tsx --tsconfig tsconfig.json scripts/comment-to-feed.ts --apply [--out ~/Documents/AlphaDigital-AI/rollback/comment-to-feed.csv]
//   npx tsx --tsconfig tsconfig.json scripts/comment-to-feed.ts --rollback ~/Documents/AlphaDigital-AI/rollback/comment-to-feed.csv
// Each lead with a non-empty Lead.comment gets one NOTE «З поля «Коментар»: …» dated with the lead time (Час заявки, else createdAt).
// Idempotent: a lead whose feed already holds that text is skipped. Lead.comment is NOT cleared or deleted.
// The rollback file lists the created note ids (and lead numbers) — no texts, names or phones.
import { writeFileSync, readFileSync, mkdirSync } from "fs";
import { dirname } from "path";
import { db } from "@/lib/db";
import { runCommentMove, rollbackCommentMove } from "@/lib/cardSimpleServer";

const home = (p: string) => p.replace(/^~/, process.env.HOME ?? "~");

async function main() {
  const args = process.argv.slice(2);
  const ri = args.indexOf("--rollback");
  if (ri >= 0) {
    const file = home(args[ri + 1] ?? "");
    const ids = readFileSync(file, "utf8").split("\n").slice(1).map((l) => l.split(",")[0]?.trim()).filter(Boolean);
    console.log(`ROLLBACK · notes in file ${ids.length} · deleted ${await rollbackCommentMove(ids)}`);
    return;
  }
  const apply = args.includes("--apply");
  const oi = args.indexOf("--out");
  const out = home(oi >= 0 && args[oi + 1] ? args[oi + 1] : `~/Documents/AlphaDigital-AI/rollback/comment-to-feed-${new Date().toISOString().slice(0, 10)}.csv`);
  const r = await runCommentMove({ apply });
  console.log(`${apply ? "APPLY" : "DRY RUN (nothing written)"} · leads with a comment ${r.total} · to move ${r.moves.length} · already in the feed ${r.already} · blank ${r.empty}`);
  console.log(`lead numbers: ${r.moves.map((m) => `#${m.number}`).join(" ") || "—"}`);
  if (apply) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, ["activityId,leadId,number", ...r.created.map((c) => `${c.activityId},${c.leadId},${c.number}`)].join("\n") + "\n");
    console.log(`written ${r.created.length} · rollback file: ${out}`);
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
