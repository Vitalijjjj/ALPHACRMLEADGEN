// «Стрічка» of a lead — server: reads the timeline, recordings, messenger messages (only those the viewer may see) and КП events.
// A lazy table that is not there yet (or is refused by the dev guard) simply adds nothing.
import { db } from "@/lib/db";
import { ensureVoiceSchema } from "@/lib/voiceServer";
import { ensureKpSchema } from "@/lib/kpServer";
import { dealChatWhere } from "@/lib/messenger/chat";
import type { Access } from "@/lib/messenger/adapter";
import { callItem, classifyActivity, kpItems, mergeFeed, messageItem, type CallRow, type FeedItem, type FeedKind, type KpEvRow } from "@/lib/leadFeed";

const LIMIT = 500; // the most items of one page (?limit=)
export const FEED_PAGE = 50;
const soft = async <T>(f: () => Promise<T[]>): Promise<T[]> => { try { return await f(); } catch (e) { console.error("lead feed:", e instanceof Error ? e.message : e); return []; } };

/** one page of the feed, newest first: items at or older than `before` (none — the newest; inclusive, so events sharing the boundary second are never skipped — the client drops the repeats by id); hasMore — there is an older page */
export async function leadFeed(access: Access, leadId: string, kinds: FeedKind[] = [], opts: { before?: Date | null; limit?: number } = {}): Promise<{ items: FeedItem[]; hasMore: boolean }> {
  const want = (k: FeedKind) => !kinds.length || kinds.includes(k);
  const n = Math.min(LIMIT, Math.max(1, opts.limit ?? FEED_PAGE)), take = n + 1;
  const before = opts.before ?? new Date("9999-12-31T00:00:00Z");
  const [acts, calls, msgs, kp] = await Promise.all([
    want("stage") || want("contact") || want("note")
      ? soft(() => db.activity.findMany({ where: { leadId, createdAt: { lte: before } }, orderBy: { createdAt: "desc" }, take, select: { id: true, type: true, content: true, createdAt: true } }))
      : [],
    want("call")
      ? soft(async () => { await ensureVoiceSchema(); return db.$queryRaw<CallRow[]>`SELECT "id","source","status","durationSec","text","createdAt" FROM "LeadCall" WHERE "leadId" = ${leadId} AND "createdAt" <= ${before} ORDER BY "createdAt" DESC LIMIT ${take}`; })
      : [],
    want("message") && !access.isBot
      ? soft(async () => db.chatMessage.findMany({
          where: { AND: [await dealChatWhere(access, leadId), { status: { notIn: ["scheduled", "preparing"] } }, { createdAt: { lte: before } }] }, orderBy: { createdAt: "desc" }, take,
          select: { id: true, channel: true, direction: true, text: true, fileName: true, status: true, createdAt: true, deletedAt: true },
        }))
      : [],
    want("kp") || want("contact")
      ? soft(async () => {
          await ensureKpSchema();
          const ev = await db.$queryRaw<KpEvRow[]>`SELECT "id","kind","slide","sec","target","device","sid","at" FROM "KpEvent" WHERE "leadId" = ${leadId} AND "at" <= ${before} ORDER BY "at" DESC LIMIT ${take * 4}`;
          const page = await db.$queryRaw<{ slides: string[] }[]>`SELECT "slides" FROM "KpPage" WHERE "leadId" = ${leadId}`;
          return kpItems(ev, page[0]?.slides?.length || 10);
        })
      : [],
  ]);
  const merged = mergeFeed([
    ...acts.map(classifyActivity).filter((x): x is FeedItem => !!x),
    ...calls.map(callItem), ...msgs.map(messageItem), ...kp,
  ], kinds);
  // a source cut at `take` may hide older items of the others' time span → there is more when anything was cut
  const cut = acts.length >= take || calls.length >= take || msgs.length >= take;
  return { items: merged.slice(0, n), hasMore: merged.length > n || cut };
}
