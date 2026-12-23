// Manual actions on a lead, made in the CRM interface — NOT the webhook and NOT automation (stage tasks, business processes).
// Stored in LeadAction (leadActionsServer.ts). The leads list: sort «За останньою дією» and the filter «Дії за 1 / 7 / 30 днів».
// The table starts empty on the day it ships — older leads simply have no actions yet.

export const ACTION_KINDS = ["stage", "comment", "step", "touch", "task", "amount", "wrote_telegram", "wrote_whatsapp", "wrote_viber", "called"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export type ListSort = "inquiry" | "action";
export const LIST_SORTS: { value: ListSort; label: string }[] = [
  { value: "inquiry", label: "За останнім зверненням" },
  { value: "action", label: "За останньою дією" },
];
export const ACTION_DAYS = [1, 7, 30] as const;
export type ActionDays = 0 | (typeof ACTION_DAYS)[number]; // 0 = all leads

export const SORT_STORAGE_KEY = "leads-sort";
export const DAYS_STORAGE_KEY = "leads-action-days";
export const asListSort = (v: unknown): ListSort => (v === "action" ? "action" : "inquiry");
export const asActionDays = (v: unknown): ActionDays => {
  const n = Number(v);
  return (ACTION_DAYS as readonly number[]).includes(n) ? (n as ActionDays) : 0;
};

const ms = (d: string | Date | null | undefined) => (d ? new Date(d).getTime() : 0);

/** leads with a manual action within the last `days` days (0 → all of them) */
export function withinActionDays<T extends { lastActionAt?: string | Date | null }>(leads: T[], days: ActionDays, now: Date = new Date()): T[] {
  if (!days) return leads;
  const since = now.getTime() - days * 86_400_000;
  return leads.filter((l) => ms(l.lastActionAt) >= since);
}

/** «За останньою дією»: freshest manual action first; leads without one keep their default order after them (stable) */
export function byLastAction<T extends { lastActionAt?: string | Date | null }>(a: T, b: T): number {
  return ms(b.lastActionAt) - ms(a.lastActionAt);
}
export { ms as actionMs };

/** the «Фільтри / сортування» button counter: how many of the two differ from the default (sort «За останнім зверненням», all leads) */
export const activeSortCount = (sort: ListSort, days: ActionDays) => (sort !== "inquiry" ? 1 : 0) + (days ? 1 : 0);
