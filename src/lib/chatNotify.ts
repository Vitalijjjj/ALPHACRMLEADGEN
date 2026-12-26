// A new message from a client in Telegram / WhatsApp → a push to the owner through the bot outbox (type chat.message).
// Quiet hours 22:00–08:00 (owner's time zone): no pushes, except leads on «Попередньо погоджено» / «Інвойс» — those are hot.
// A night message is not lost: the unread counter shows it, and ONE push per client comes at 08:00.
import { inQuiet, zoned, zonedToUtc, addDays } from "@/lib/ownerTime";

export const CHAT_QUIET_FROM = "22:00";
export const CHAT_QUIET_TO = "08:00";
export const CHAT_LOUD_STAGES = ["PRE_AGREED", "INVOICE"] as const;
export const CHAT_PUSH_CHANNELS = ["telegram", "whatsapp"] as const;
const THROTTLE_MS = 2 * 60_000; // a burst of messages from one client → one push per 2 min

/** «Олена (Квіткова Лавка): текст…» */
export function chatPushText(lead: { name: string; projectName?: string | null }, text: string, fileName?: string | null, max = 140): string {
  const who = lead.projectName?.trim() && lead.projectName.trim() !== lead.name.trim() ? `${lead.name.trim()} (${lead.projectName.trim()})` : lead.name.trim() || "Клієнт";
  const body = text.replace(/\s+/g, " ").trim() || (fileName ? `[файл] ${fileName}` : "[файл]");
  return `${who}: ${body.length > max ? `${body.slice(0, max).replace(/\s+\S*$/, "")}…` : body}`;
}

/** when the push goes out and its dedup key; null = never (a channel without pushes) */
export function chatPushPlan(o: { now: Date; tz: string; leadId: string; status: string; channel: string }): { dueAt: Date; key: string; night: boolean } | null {
  if (!(CHAT_PUSH_CHANNELS as readonly string[]).includes(o.channel)) return null;
  const loud = (CHAT_LOUD_STAGES as readonly string[]).includes(o.status);
  if (loud || !inQuiet(o.now, o.tz, CHAT_QUIET_FROM, CHAT_QUIET_TO)) {
    return { dueAt: o.now, key: `chat:${o.leadId}:${Math.floor(o.now.getTime() / THROTTLE_MS)}`, night: false };
  }
  const z = zoned(o.now, o.tz);
  const today = zonedToUtc(z.day, CHAT_QUIET_TO, o.tz);
  const end = today.getTime() > o.now.getTime() ? today : zonedToUtc(addDays(z.day, 1), CHAT_QUIET_TO, o.tz);
  return { dueAt: end, key: `chat-night:${o.leadId}:${end.toISOString().slice(0, 10)}`, night: true };
}
