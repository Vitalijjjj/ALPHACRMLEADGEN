// The daily GA4 → CRM run of /api/site/sync as steps inside ONE time budget (pure orchestration — the steps are injected).
// Deadline = the start of the request + 60 s − 8 s. The main site sync gets min(40 s, what is left); the GA4 lead-event sync and the
// lead ↔ GA4 matching get the budget and skip themselves with «skipped: time budget» (written to Ga4LeadSyncLog) when < 15 s is left.
// Last step (17.12): the Google Ads sheets («Google → CRM» …, then the spend → cashflow when on) — the same rule: with < 15 s left it is
// skipped and the journal gets «skipped: time budget (Google sheets)»; the answer stays 200 (it depends only on the main sync).
import type { SiteSyncResult } from "@/lib/siteServer";
import { MIN_STEP_MS, SITE_STEP_MAX_MS, SKIPPED, type Budget } from "@/lib/timeBudget";

export interface SitePipelineIo {
  site(deadlineMs: number, budget: Budget): Promise<SiteSyncResult>;
  leads(budget: Budget): Promise<unknown>;
  /** the Google Ads sheets sync (optional step after the GA4 ones) */
  google?(budget: Budget): Promise<unknown>;
  /** writes a skipped step to the journal */
  skipLog?(reason: string): Promise<void>;
}

export const GOOGLE_SKIPPED = `${SKIPPED} (Google sheets)`;

const errOf = (e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export async function runSitePipeline(io: SitePipelineIo, budget: Budget): Promise<{ site: SiteSyncResult; leadEvents: unknown; googleSheets?: unknown }> {
  const site = await io.site(Math.max(0, Math.min(SITE_STEP_MAX_MS, budget.left())), budget);
  const leadEvents = await io.leads(budget).catch(errOf);
  if (!io.google) return { site, leadEvents };
  let googleSheets: unknown;
  if (budget.left() < MIN_STEP_MS) {
    googleSheets = { skipped: GOOGLE_SKIPPED };
    await io.skipLog?.(GOOGLE_SKIPPED).catch(() => null);
  } else {
    googleSheets = await io.google(budget).catch(errOf);
  }
  return { site, leadEvents, googleSheets };
}
