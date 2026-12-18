// Bot events (17.12): «без нагадувань» for every task that is open NOW — only tasks created later get task.due events.
// Run once when the events are switched on (Settings → Бот). NOT run automatically.
// DRY RUN BY DEFAULT. Writes only the new table BotTaskMute (task ids); tasks themselves are not changed.
//   npx tsx --tsconfig tsconfig.json scripts/bot-mute-open-tasks.ts [--dry-run]             # dry run (the default)
//   npx tsx --tsconfig tsconfig.json scripts/bot-mute-open-tasks.ts --apply [--out file.csv]
//   npx tsx --tsconfig tsconfig.json scripts/bot-mute-open-tasks.ts --rollback file.csv
// Idempotent (ON CONFLICT DO NOTHING). The rollback file holds the task ids this run added (no titles).
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname } from "path";
import { db } from "@/lib/db";
import { ensureBotTables } from "@/lib/ownerBotServer";
import { planMute, runMute, rollbackMute } from "@/lib/botMuteServer";

const home = (p: string) => p.replace(/^~/, process.env.HOME ?? "~");

async function main() {
  const args = process.argv.slice(2);
  await ensureBotTables();
  const ri = args.indexOf("--rollback");
  if (ri >= 0) {
    const ids = readFileSync(home(args[ri + 1] ?? ""), "utf8").split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
    console.log(`ROLLBACK · in file ${ids.length} · removed ${await rollbackMute(ids)}`);
    return;
  }
  const apply = args.includes("--apply");
  const p = await planMute();
  console.log(`${apply ? "APPLY" : "DRY RUN (nothing written)"} · open tasks ${p.open} · already muted ${p.already} · to mute ${p.todo.length}`);
  if (!apply) return;
  const added = await runMute(p.todo);
  const oi = args.indexOf("--out");
  const out = home(oi >= 0 && args[oi + 1] ? args[oi + 1] : `~/Documents/AlphaDigital-AI/rollback/bot-mute-${new Date().toISOString().slice(0, 10)}.csv`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, ["taskId", ...added].join("\n") + "\n");
  console.log(`muted ${added.length} · rollback file: ${out}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
