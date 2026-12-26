// A client wrote in Telegram / WhatsApp → push to the owner (bot outbox, chat.message). Never throws: a push must not break the chat.
import { db } from "@/lib/db";
import { enqueue } from "@/lib/botOutboxServer";
import { getPeople, ownerOf } from "@/lib/botAuthServer";
import { getOwnerBot, leadObj } from "@/lib/ownerBotServer";
import { chatPushPlan, chatPushText } from "@/lib/chatNotify";

export async function notifyChatIncoming(m: { dealId: string; channel: string; text: string; fileName?: string | null; messageId?: string }, now = new Date()): Promise<string | null> {
  try {
    const s = await getOwnerBot();
    if (!s.enabled) return null;
    const lead = await db.lead.findUnique({ where: { id: m.dealId }, select: { id: true, number: true, name: true, projectName: true, phone: true, status: true } });
    if (!lead) return null;
    const plan = chatPushPlan({ now, tz: s.tz, leadId: lead.id, status: lead.status, channel: m.channel });
    if (!plan) return null;
    const text = chatPushText(lead, m.text, m.fileName);
    return await enqueue("chat.message", {
      recipients: [ownerOf(await getPeople())], chatId: null, buttons: ["open"], lead: leadObj(lead, s),
      channel: m.channel, text, night: plan.night,
    }, { dueAt: plan.dueAt, key: plan.key });
  } catch (e) { console.error("chat push:", e instanceof Error ? e.message : e); return null; }
}
