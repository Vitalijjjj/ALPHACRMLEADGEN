// Google Ads spend («Google → CRM» → GAdsDaily) → the cashflow, the same way «FB → CRM» writes Facebook spend (adsFeedServer.syncFbCashflow):
// one «Реклама» expense per day × Google campaign, in ₴ (GAdsDaily.spendUah: the sheet currency at the NBU rate of the day),
// counterparty «Google Ads» (GOOGLE_CASH_PLATFORM — what «Реклама → Контекст» and its CPL already count), from the account the owner chose.
// Pure planning here (tested on fixtures); the server part is gadsCashServer.ts.
//
// Safety: OFF until the owner turns it on in Settings (Setting «gadsCash») — today Google spend is entered by hand, and both together
// would count it twice. Even when on, a day that already has a manual «Google Ads» expense is left to the manual one (reported).

export const GADS_CASH_KEY = "gadsCash";
export const GADS_CASH_CREATED_BY = "Google Ads (таблиця)";
export type GadsCashSettings = { enabled: boolean; accountId: string; from: string };
export const DEFAULT_GADS_CASH: GadsCashSettings = { enabled: false, accountId: "", from: "" };

export function normalizeGadsCash(raw: unknown): GadsCashSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<GadsCashSettings>;
  return {
    enabled: v.enabled === true,
    accountId: typeof v.accountId === "string" ? v.accountId.trim() : "",
    from: typeof v.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.from) ? v.from : "",
  };
}

/** GAdsDaily summed per day × campaign */
export type GSpendRow = { day: string; cid: string; name: string; uah: number; amt: number; cur: string };
/** our earlier operations (createdBy = GADS_CASH_CREATED_BY) */
export type OwnTx = { id: string; day: string; amount: number; accountId: string; adCampaignId: string | null; comment: string | null };
export type GadsCashPlan = {
  create: { day: string; uah: number; adCampaignId: string | null; comment: string }[];
  update: { id: string; uah: number; comment: string }[];
  remove: string[];
  manualDays: string[]; // days left to a manual «Google Ads» expense
  days: number; uah: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
export const gadsComment = (r: Pick<GSpendRow, "name" | "amt" | "cur" | "cid">) => `Google Ads · ${r.name}: ${r.amt.toFixed(2)} ${r.cur} · gads:${r.cid}`;
export const gadsIdOf = (comment: string | null) => comment?.match(/gads:(\d+)\s*$/)?.[1] ?? "";

/**
 * rows → what to create / correct / remove so the cashflow equals GAdsDaily (from `from`, on `accountId`).
 * `campaignOf`: Google campaign → CRM campaign of «Контекст» by the same name (null = counted by the platform «Google Ads»).
 */
export function planGadsCash(args: {
  rows: GSpendRow[]; own: OwnTx[]; manualDays: Set<string>; accountId: string; from: string; campaignOf: (name: string) => string | null;
}): GadsCashPlan {
  const { rows, own, manualDays, accountId, from, campaignOf } = args;
  const key = (day: string, gid: string) => `${day}|${gid}`;
  const byKey = new Map(own.map((t) => [key(t.day, gadsIdOf(t.comment)), t]));
  const plan: GadsCashPlan = { create: [], update: [], remove: [], manualDays: [], days: 0, uah: 0 };
  const keep = new Set<string>();
  const days = new Set<string>(), manual = new Set<string>();
  for (const r of rows) {
    const uah = round2(r.uah);
    if (!(uah > 0) || (from && r.day < from)) continue;
    if (manualDays.has(r.day)) { manual.add(r.day); continue; }
    days.add(r.day);
    plan.uah += uah;
    const comment = gadsComment(r);
    const ex = byKey.get(key(r.day, r.cid));
    if (!ex) { plan.create.push({ day: r.day, uah, adCampaignId: campaignOf(r.name), comment }); continue; }
    keep.add(ex.id);
    if (Math.abs(ex.amount - uah) >= 0.01 || ex.accountId !== accountId || ex.comment !== comment) plan.update.push({ id: ex.id, uah, comment });
  }
  plan.remove = own.filter((t) => !keep.has(t.id)).map((t) => t.id);
  plan.manualDays = [...manual].sort();
  plan.days = days.size;
  plan.uah = round2(plan.uah);
  return plan;
}
