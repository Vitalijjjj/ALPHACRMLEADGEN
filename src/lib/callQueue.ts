// The call queue of the day (morning plan, /next, Bot API). Pure. Shared by the owner bot and the Bot API (identical file).
// Order (owner, 17.12): 1 agreed time today · 2 Новий лід · 3 Кваліфікація · 4 Інвойс · 5 Попередньо погоджено · 6 Зустріч проведена ·
//        7 КП · 8 Зустріч призначена · 9 Цільовий лід · 10 the rest. «Передоплата отримана» is not called — listed apart when stale.
// A stage is matched by its id or by its exact name (custom funnels), like leadFactsServer does for «Цільовий лід» (id QUALIFIED).
import { zoned } from "@/lib/ownerTime";

export const QUEUE_ORDER: readonly { id: string; labels: string[] }[] = [
  { id: "NEW_LEAD", labels: ["новий лід"] },
  { id: "QUALIFICATION", labels: ["кваліфікація"] },
  { id: "INVOICE", labels: ["інвойс"] },
  { id: "PRE_AGREED", labels: ["попередньо погоджено"] },
  { id: "MEETING_DONE", labels: ["зустріч проведена"] },
  { id: "PROPOSAL", labels: ["комерційна пропозиція", "кп"] },
  { id: "SCHEDULED_PROPOSAL", labels: ["зустріч призначена"] },
  { id: "QUALIFIED", labels: ["цільовий лід"] },
];
const REST_RANK = QUEUE_ORDER.length + 2;
/** 0-based place in QUEUE_ORDER, or -1 */
export function queueStageIndex(status: string, label = ""): number {
  const byId = QUEUE_ORDER.findIndex((q) => q.id === status);
  if (byId >= 0) return byId;
  const l = label.trim().toLowerCase();
  return l ? QUEUE_ORDER.findIndex((q) => q.labels.includes(l)) : -1;
}
export const PREPAYMENT = "PREPAYMENT";

export type QueueLead = {
  id: string; number: number; name: string; phone: string | null; status: string; stageLabel: string; stageKind: "active" | "win" | "loss";
  calendarAt: Date | null; pushAt: Date | null; lastActionAt: Date | null; createdAt: Date;
};
export type QueueEntry = QueueLead & { rank: number; agreedAt: Date | null; idleDays: number };

const DAY = 86_400_000;
export const idleDays = (l: Pick<QueueLead, "lastActionAt" | "createdAt">, now: Date) => Math.max(0, Math.floor((now.getTime() - (l.lastActionAt ?? l.createdAt).getTime()) / DAY));

export function callQueue(leads: QueueLead[], now: Date, tz: string, skip: Set<string> = new Set()): QueueEntry[] {
  const today = zoned(now, tz).day;
  const agreed = (l: QueueLead) => [l.calendarAt, l.pushAt].filter((d): d is Date => !!d && zoned(d, tz).day === today).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  const out: QueueEntry[] = [];
  for (const l of leads) {
    if (l.stageKind !== "active" || l.status === PREPAYMENT || skip.has(l.id)) continue;
    const a = agreed(l);
    const i = queueStageIndex(l.status, l.stageLabel);
    out.push({ ...l, agreedAt: a, idleDays: idleDays(l, now), rank: a ? 1 : i >= 0 ? i + 2 : REST_RANK });
  }
  return out.sort((x, y) => x.rank - y.rank
    || (x.agreedAt && y.agreedAt ? x.agreedAt.getTime() - y.agreedAt.getTime() : 0)
    || y.idleDays - x.idleDays || x.number - y.number);
}

/** «Передоплата отримана» longer than `days` (by the last action) */
export function stalePrepayments(leads: QueueLead[], now: Date, days: number) {
  return leads.filter((l) => l.status === PREPAYMENT && idleDays(l, now) > days).map((l) => ({ ...l, idleDays: idleDays(l, now) }));
}

export const DEFAULT_STAGE_TEMPLATES: Record<string, string> = {
  NEW_LEAD: "Познайомитись, уточнити задачу, терміни й бюджет",
  QUALIFICATION: "Додзвонитись і кваліфікувати",
  QUALIFIED: "Запропонувати зустріч / показати кейси",
  SCHEDULED_PROPOSAL: "Підтвердити зустріч",
  PROPOSAL: "Чи переглянули КП? Які питання?",
  MEETING_DONE: "Підсумки зустрічі, наступний крок",
  PRE_AGREED: "Взяти реквізити, підготувати інвойс",
  INVOICE: "Нагадати про оплату інвойсу",
  MISSED_CALL: "Ще одна спроба додзвонитись",
};
