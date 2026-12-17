// «без нагадувань» for the tasks open at the bot's start (scripts/bot-mute-open-tasks.ts). Only the BotTaskMute table is written.
import { db } from "@/lib/db";
import { ensureBotTables } from "@/lib/ownerBotServer";

export async function planMute() {
  await ensureBotTables();
  const open = await db.task.findMany({ where: { status: { not: "DONE" } }, select: { id: true } });
  const muted = new Set((await db.$queryRaw<{ taskId: string }[]>`SELECT "taskId" FROM "BotTaskMute"`).map((r) => r.taskId));
  return { open: open.length, already: open.filter((t) => muted.has(t.id)).length, todo: open.filter((t) => !muted.has(t.id)).map((t) => t.id) };
}
export async function runMute(ids: string[]): Promise<string[]> {
  const added: string[] = [];
  for (const id of ids) if ((await db.$executeRaw`INSERT INTO "BotTaskMute" ("taskId") VALUES (${id}) ON CONFLICT DO NOTHING`) > 0) added.push(id);
  return added;
}
export async function rollbackMute(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  return db.$executeRaw`DELETE FROM "BotTaskMute" WHERE "taskId" = ANY(${ids})`;
}
