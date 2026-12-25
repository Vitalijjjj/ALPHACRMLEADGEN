// «Видалити переписку і записи цього клієнта» — the client's request to erase their data. Owner only, confirmed by typing the
// lead's name. Erases: messenger messages + their files, conversation recordings (transcripts, AI analysis; the Mac worker
// deletes the audio it still holds on its next sync — the CRM no longer knows those calls), КП tracking, bot pushes that carry
// message / transcript text, timeline notes that quote the conversation. The lead itself stays. The change log gets ONE entry with
// counts only — no content.
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/auditLogServer";

/** the text the owner types to confirm: the lead's name (or «Угода #N» when it has none) */
export const wipeConfirmText = (l: { name: string; number: number }) => l.name.trim() || `Угода #${l.number}`;
export const wipeConfirmOk = (l: { name: string; number: number }, typed: unknown) =>
  typeof typed === "string" && typed.trim().replace(/\s+/g, " ").toLowerCase() === wipeConfirmText(l).replace(/\s+/g, " ").toLowerCase();

const exists = async (table: string) => (await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass(${`"${table}"`})::text AS t`)[0]?.t != null;
// timeline notes that quote what was said / written (the rest of the timeline — stages, tasks — stays)
const QUOTING_NOTES = ["Повідомлення клієнту видалено", "Підсумок розмови (AI"];

export type WipeResult = { messages: number; files: number; calls: number; analyses: number; kpEvents: number; pushes: number; notes: number };

export async function wipeLeadData(leadId: string, actor: string | null): Promise<WipeResult | null> {
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true } });
  if (!lead) return null;
  const r: WipeResult = { messages: 0, files: 0, calls: 0, analyses: 0, kpEvents: 0, pushes: 0, notes: 0 };
  const [chat, chatFiles, calls, analyses, kp, outbox] = await Promise.all(["ChatMessage", "ChatFile", "LeadCall", "CallAnalysis", "KpEvent", "BotOutbox"].map(exists));
  await db.$transaction(async (tx) => {
    if (chat) {
      const fileIds = (await tx.$queryRaw<{ fileId: string }[]>`SELECT DISTINCT "fileId" FROM "ChatMessage" WHERE "dealId" = ${leadId} AND "fileId" IS NOT NULL`).map((f) => f.fileId);
      r.messages = await tx.$executeRaw`DELETE FROM "ChatMessage" WHERE "dealId" = ${leadId}`;
      // a file is deleted only when no other conversation still points at it
      if (chatFiles && fileIds.length) r.files = await tx.$executeRaw`DELETE FROM "ChatFile" f WHERE f."id" = ANY(${fileIds}) AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."fileId" = f."id")`;
    }
    if (analyses) r.analyses = await tx.$executeRaw`DELETE FROM "CallAnalysis" WHERE "leadId" = ${leadId}`;
    if (calls) r.calls = await tx.$executeRaw`DELETE FROM "LeadCall" WHERE "leadId" = ${leadId}`;
    if (kp) r.kpEvents = await tx.$executeRaw`DELETE FROM "KpEvent" WHERE "leadId" = ${leadId}`;
    if (outbox) r.pushes = await tx.$executeRaw`DELETE FROM "BotOutbox" WHERE "type" IN ('chat.message', 'transcript.ready') AND "payload"->'lead'->>'id' = ${leadId}`;
    r.notes = (await tx.activity.deleteMany({ where: { leadId, OR: QUOTING_NOTES.map((p) => ({ content: { startsWith: p } })) } })).count;
  });
  await writeAudit({
    actor, entity: "lead", entityId: leadId, leadId, action: "delete",
    summary: `Видалено переписку і записи клієнта на його запит: повідомлень ${r.messages}, файлів ${r.files}, записів розмов ${r.calls}, AI-розборів ${r.analyses}, подій КП ${r.kpEvents}`,
  });
  return r;
}
