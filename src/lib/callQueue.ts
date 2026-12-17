// The call queue of the day (morning plan, /next, Bot API). Pure. Shared by the owner bot and the Bot API (identical file).
// Order: 1 agreed time today · 2 new leads · 3 Інвойс · 4 Попередньо погоджено · 5 Зустріч проведена · 6 КП ·
//        7 Зустріч призначена · 8 Цільовий лід (QUALIFIED) · 9 the rest. «Передоплата отримана» is not called — listed apart when stale.
import { zoned } from "@/lib/ownerTime";

export const QUEUE_ORDER = ["NEW_LEAD", "INVOICE", "PRE_AGREED", "MEETING_DONE", "PROPOSAL", "SCHEDULED_PROPOSAL", "QUALIFIED"] as const;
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
    const i = (QUEUE_ORDER as readonly string[]).indexOf(l.status);
    out.push({ ...l, agreedAt: a, idleDays: idleDays(l, now), rank: a ? 1 : i >= 0 ? i + 2 : 9 });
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
