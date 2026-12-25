// «Стрічка» of a lead — server: reads the timeline, recordings, messenger messages (only those the viewer may see) and КП events.
// A lazy table that is not there yet (or is refused by the dev guard) simply adds nothing.
import { db } from "@/lib/db";
import { ensureVoiceSchema } from "@/lib/voiceServer";
import { ensureKpSchema } from "@/lib/kpServer";
import { dealChatWhere } from "@/lib/messenger/chat";
import type { Access } from "@/lib/messenger/adapter";
import { callItem, classifyActivity, kpItems, mergeFeed, messageItem, type CallRow, type FeedItem, type FeedKind, type KpEvRow } from "@/lib/leadFeed";

const LIMIT = 500;
const soft = async <T>(f: () => Promise<T[]>): Promise<T[]> => { try { return await f(); } catch (e) { console.error("lead feed:", e instanceof Error ? e.message : e); return []; } };

export async function leadFeed(access: Access, leadId: string, kinds: FeedKind[] = []): Promise<FeedItem[]> {
  const want = (k: FeedKind) => !kinds.length || kinds.includes(k);
  const [acts, calls, msgs, kp] = await Promise.all([
    want("stage") || want("contact") || want("note")
      ? soft(() => db.activity.findMany({ where: { leadId }, orderBy: { createdAt: "desc" }, take: LIMIT, select: { id: true, type: true, content: true, createdAt: true } }))
      : [],
    want("call")
      ? soft(async () => { await ensureVoiceSchema(); return db.$queryRaw<CallRow[]>`SELECT "id","source","status","durationSec","text","createdAt" FROM "LeadCall" WHERE "leadId" = ${leadId} ORDER BY "createdAt" DESC LIMIT ${LIMIT}`; })
      : [],
    want("message") && !access.isBot
      ? soft(async () => db.chatMessage.findMany({
          where: { AND: [await dealChatWhere(access, leadId), { status: { notIn: ["scheduled", "preparing"] } }] }, orderBy: { createdAt: "desc" }, take: LIMIT,
          select: { id: true, channel: true, direction: true, text: true, fileName: true, status: true, createdAt: true, deletedAt: true },
        }))
      : [],
    want("kp") || want("contact")
      ? soft(async () => {
          await ensureKpSchema();
          const ev = await db.$queryRaw<KpEvRow[]>`SELECT "id","kind","slide","sec","target","device","sid","at" FROM "KpEvent" WHERE "leadId" = ${leadId} ORDER BY "at" DESC LIMIT ${LIMIT * 4}`;
          const page = await db.$queryRaw<{ slides: string[] }[]>`SELECT "slides" FROM "KpPage" WHERE "leadId" = ${leadId}`;
          return kpItems(ev, page[0]?.slides?.length || 10);
        })
      : [],
  ]);
  return mergeFeed([
    ...acts.map(classifyActivity).filter((x): x is FeedItem => !!x),
    ...calls.map(callItem), ...msgs.map(messageItem), ...kp,
  ], kinds).slice(0, LIMIT);
}
